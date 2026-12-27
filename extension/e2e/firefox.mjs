// End-to-end against the REAL app in an installed Firefox: the built extension + real
// tmdm-native-host + a running TM Download Manager. Windows only.
//
// Build and start everything as for real-app.mjs (no test server needed), start the app with a
// fresh TMDM_DATA_DIR, then:
//   TMDM_APP_DATA=<dir> TMDM_APP_PID=<pid of tmdm.exe> node e2e/firefox.mjs
// The app registers the native host for Firefox itself. The script stops the app once, to check
// that a download starts it again.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import puppeteer from 'puppeteer-core';

const extDir = resolve(import.meta.dirname, '..', 'build', 'firefox');
const firefox = process.env.TMDM_E2E_FIREFOX_PATH ?? 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';
const dataDir = process.env.TMDM_APP_DATA;
const appPid = Number(process.env.TMDM_APP_PID);
const appUrl = `http://127.0.0.1:${process.env.TMDM_APP_CDP ?? 9222}`;
assert.ok(dataDir && appPid, 'set TMDM_APP_DATA and TMDM_APP_PID');
assert.ok(existsSync(firefox), 'Firefox is not installed');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(200);
  }
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

const files = Object.fromEntries(['link', 'cookie', 'form', 'closed'].map((n) => [n, randomBytes(3 << 20)]));
const posts = [];
const agents = [];
const site = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const name = /^\/get\/(\w+)\.zip$/.exec(req.url)?.[1];
    if (!name) {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'session=abc123; Path=/; HttpOnly' });
      return res.end(
        '<!doctype html><title>Firefox e2e</title>' +
          ['link', 'cookie', 'closed'].map((n) => `<p><a id="${n}" href="/get/${n}.zip">${n}</a>`).join('') +
          '<form method="post" action="/get/form.zip"><input name="report" value="a&amp;b c"><button id="form">Get</button></form>',
      );
    }
    if (name === 'cookie' && !req.headers.cookie?.includes('session=abc123')) return res.writeHead(403).end();
    if (name === 'form') {
      posts.push(req.method);
      if (req.method !== 'POST' || new URLSearchParams(body).get('report') !== 'a&b c') return res.writeHead(404).end();
    }
    agents.push(req.headers['user-agent'] ?? '');
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${name}.zip"`,
      'Content-Length': files[name].length,
    });
    res.end(files[name]);
  });
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${site.address().port}`;

let app;
const connect = async () => (app = await chromium.connectOverCDP(appUrl));
/** The app window showing `view`. */
async function appPage(view) {
  for (const page of app.contexts().flatMap((c) => c.pages())) {
    const is = await page.evaluate(() => window.__TMDM_ROUTE__?.view ?? 'main').catch(() => null);
    if (is === view) return page;
  }
  return null;
}
const invoke = async (cmd, args) =>
  (await appPage('main')).evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

const tmp = mkdtempSync(join(tmpdir(), 'tmdm-firefox-'));
const appDownloads = mkdtempSync(join(tmp, 'app-'));
const browserDownloads = mkdtempSync(join(tmp, 'browser-'));

let browser;
let failed = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`  ✔ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✘ ${name}\n    ${e.message}`);
  }
}

/** A new tab for each download: a cancelled download leaves a tab that can't be navigated again. */
async function openSite() {
  const page = await browser.newPage();
  await page.goto(`${origin}/`);
  return page;
}

/** Clicks the link, accepts the app's Download File window and compares the finished file. */
async function downloadInApp(id) {
  const page = await openSite();
  await page.click(`#${id}`);
  const capture = await until(() => appPage('capture'), 20000, 'capture window');
  await capture.getByRole('button', { name: 'Start download' }).click({ timeout: 10000 });
  const item = await until(async () => {
    const { items } = await invoke('bootstrap');
    return items.find((i) => i.fileName === `${id}.zip` && i.status === 'completed');
  }, 60000, 'download completion');
  assert.equal(sha(readFileSync(join(item.saveDir, item.fileName))), sha(files[id]), 'file differs from the server');
  return item;
}

try {
  await connect();
  await invoke('update_settings', { patch: { downloads: { defaultDir: appDownloads }, capture: { formDownloads: false } } });
  browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: firefox,
    headless: true,
    env: { ...process.env, TMDM_DATA_DIR: dataDir, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${new URL(appUrl).port}` },
    extraPrefsFirefox: { 'browser.download.folderList': 2, 'browser.download.dir': browserDownloads },
  });
  console.log(`  ${await browser.version()}`);
  await browser.installExtension(extDir);

  await step('the extension connects to the app', () =>
    until(async () => (await invoke('integration_status')).connected, 20000, 'extension hello'));
  await step('a link download is taken over, with its referrer', async () => {
    const item = await downloadInApp('link');
    assert.ok(item.referer?.startsWith(origin), `referrer: ${item.referer}`);
  });
  await step('a download behind a login cookie works, as Firefox', async () => {
    await downloadInApp('cookie');
    assert.match(agents.at(-1), /Firefox\//);
  });
  await step('a form download stays in Firefox while the option is off', async () => {
    await (await openSite()).click('#form');
    await until(async () => existsSync(join(browserDownloads, 'form.zip')), 15000, 'Firefox saving the file');
    assert.deepEqual(posts, ['POST']);
    assert.equal(await appPage('capture'), null);
  });
  await step('a form download is taken over while the option is on', async () => {
    await invoke('update_settings', { patch: { capture: { formDownloads: true } } });
    await sleep(1000);
    // The extension learns the app's rules when it says hello again.
    await browser.close();
    browser = await puppeteer.launch({
      browser: 'firefox',
      executablePath: firefox,
      headless: true,
      env: { ...process.env, TMDM_DATA_DIR: dataDir },
      extraPrefsFirefox: { 'browser.download.folderList': 2, 'browser.download.dir': browserDownloads },
    });
    await browser.installExtension(extDir);
    await sleep(2000);
    posts.length = 0;
    await downloadInApp('form');
    assert.deepEqual(posts, ['POST', 'POST']);
  });
  await step('a download starts the app when it is closed', async () => {
    await app.close();
    process.kill(appPid);
    await sleep(3000);
    await browser.close();
    browser = await puppeteer.launch({
      browser: 'firefox',
      executablePath: firefox,
      headless: true,
      env: { ...process.env, TMDM_DATA_DIR: dataDir, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${new URL(appUrl).port}` },
      extraPrefsFirefox: { 'browser.download.folderList': 2, 'browser.download.dir': browserDownloads },
    });
    await browser.installExtension(extDir);
    await until(async () => connect(), 30000, 'the app starting');
    await until(() => appPage('main'), 15000, 'main window');
    await downloadInApp('closed');
  });
} finally {
  await browser?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
  site.close();
}
console.log(failed ? `FIREFOX E2E: ${failed} failed` : 'FIREFOX E2E PASSED');
process.exitCode = failed ? 1 : 0;
