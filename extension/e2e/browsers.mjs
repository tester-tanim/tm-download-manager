// End-to-end against the REAL app in an installed browser: the built extension + real
// tmdm-native-host + a running TM Download Manager. Windows only.
//
//   node e2e/browsers.mjs chrome | edge | brave | firefox
//
// Build and start everything as for real-app.mjs (no test server needed), start the app with a
// fresh TMDM_DATA_DIR, then set TMDM_APP_DATA=<dir>.
// The app registers the native host itself. The script stops the app once, to check that a
// download starts it again, and ends any tmdm-native-host.exe to check the recovery.
// It drives Settings > Browsers too; TMDM_E2E_SHOT=<file.png> keeps pictures of that tab.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import puppeteer from 'puppeteer-core';

const name = process.argv[2] ?? 'firefox';
const isFirefox = name === 'firefox';
const paths = {
  firefox: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
  chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  brave: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
};
assert.ok(name in paths, 'browser: chrome, edge, brave or firefox');
/** As Settings lists it. */
const displayName = { chrome: 'Google Chrome', edge: 'Microsoft Edge', brave: 'Brave', firefox: 'Mozilla Firefox' }[name];
// Brave reads Chrome's registry key on Windows.
const registryRoot = { chrome: 'Google\\Chrome', edge: 'Microsoft\\Edge', brave: 'Google\\Chrome', firefox: 'Mozilla' }[name];
const extensionId = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'identity.json'), 'utf8')).chromeId;
const executable = process.env.TMDM_E2E_BROWSER_PATH ?? paths[name];
const extDir = resolve(import.meta.dirname, '..', 'build', isFirefox ? 'firefox' : 'chromium');
const dataDir = process.env.TMDM_APP_DATA;
const appUrl = `http://127.0.0.1:${process.env.TMDM_APP_CDP ?? 9222}`;
assert.ok(dataDir, 'set TMDM_APP_DATA to the running app data folder');
assert.ok(existsSync(executable), `${name} is not installed`);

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
/** The running app's process, as it names itself for the native host. */
const appPid = () => JSON.parse(readFileSync(join(dataDir, 'ipc.json'), 'utf8')).pid;
const isRunning = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Kills the native hosts the test's browser started, and returns how many. Never by name: the
 * computer may be running one for the user's own browser.
 */
function killTestHosts() {
  const query = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress';
  const all = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', query], { encoding: 'utf8', maxBuffer: 1 << 25 }));
  const parents = new Map(all.map((p) => [p.ProcessId, p.ParentProcessId]));
  const startedByTest = (pid) => {
    for (const seen = new Set(); pid && !seen.has(pid); pid = parents.get(pid)) {
      if (pid === browser.process().pid) return true;
      seen.add(pid);
    }
    return false;
  };
  const hosts = all.filter((p) => p.Name === 'tmdm-native-host.exe' && startedByTest(p.ProcessId));
  for (const host of hosts) process.kill(host.ProcessId);
  return hosts.length;
}

const links = ['link', 'cookie', 'excluded', 'off', 'bypass', 'secret', 'private', 'plain', 'keyed', 'type', 'mime', 'small', 'slow', 'after', 'many1', 'many2', 'many3', 'many4', 'many5', 'closed', 'lost'];
const files = Object.fromEntries([...links, 'form'].map((n) => [n, randomBytes(3 << 20)]));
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
          links.map((n) => `<p><a id="${n}" href="/get/${n}.zip">${n}</a>`).join('') +
          '<form method="post" action="/get/form.zip"><input name="report" value="a&amp;b c"><button id="form">Get</button></form>',
      );
    }
    if (name === 'cookie' && !req.headers.cookie?.includes('session=abc123')) return res.writeHead(403).end();
    if (name === 'form') {
      posts.push({ method: req.method, type: req.headers['content-type'], origin: req.headers.origin });
      if (req.method !== 'POST' || new URLSearchParams(body).get('report') !== 'a&b c') return res.writeHead(404).end();
    }
    agents.push(req.headers['user-agent'] ?? '');
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${name}.zip"`,
      'Content-Length': files[name].length,
    });
    if (name !== 'slow') return res.end(files[name]);
    // Slow enough to still be running when the same address is asked for again.
    let at = 0;
    const timer = setInterval(() => {
      res.write(files.slow.subarray(at, (at += 32 * 1024)));
      if (at >= files.slow.length) (clearInterval(timer), res.end());
    }, 400);
    res.on('close', () => clearInterval(timer));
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

const tmp = mkdtempSync(join(tmpdir(), `tmdm-${name}-`));
const appDownloads = mkdtempSync(join(tmp, 'app-'));
const browserDownloads = mkdtempSync(join(tmp, 'browser-'));

let browser;
let profiles = 0;
/** A fresh browser with the extension; it reads the app's capture rules as it connects. */
async function launch(extraEnv = {}) {
  await browser?.close();
  const env = { ...process.env, TMDM_DATA_DIR: dataDir, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${new URL(appUrl).port}`, ...extraEnv };
  const common = { executablePath: executable, headless: true, env };
  if (isFirefox) {
    browser = await puppeteer.launch({
      ...common,
      browser: 'firefox',
      extraPrefsFirefox: { 'browser.download.folderList': 2, 'browser.download.dir': browserDownloads },
    });
  } else {
    const profile = join(tmp, `profile-${++profiles}`);
    mkdirSync(join(profile, 'Default'), { recursive: true });
    writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: browserDownloads, prompt_for_download: false } }));
    browser = await puppeteer.launch({ ...common, browser: 'chrome', userDataDir: profile, enableExtensions: true, pipe: true });
  }
  await browser.installExtension(extDir, { enabledInIncognito: true });
  await sleep(2500);
}
const settings = (patch) => invoke('update_settings', { patch });
const items = async () => (await invoke('bootstrap')).items;
const captureSettings = async () => (await invoke('bootstrap')).settings.capture;
/** Opens Settings > Browsers in the app's window, as a person would, and closes it again. */
async function inBrowserSettings(use) {
  const main = await appPage('main');
  await main.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = main.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('tab', { name: 'Browsers' }).click();
  await use(dialog, main);
  await dialog.getByRole('button', { name: 'Close' }).click();
}
/** The text on the extension's toolbar button (Chromium only: Firefox's background is out of reach). */
async function badge() {
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(extensionId), { timeout: 15000 });
  return (await target.worker()).evaluate(() => chrome.action.getBadgeText({}));
}
/** The browser saved the file itself: it is in its folder, and the app never listed it. */
async function keptByBrowser(id) {
  const path = join(browserDownloads, `${id}.zip`);
  await until(async () => existsSync(path) && sha(readFileSync(path)) === sha(files[id]), 20000, `${name} saving ${id}.zip`);
  assert.equal(await appPage('capture'), null);
  assert.ok(!(await items()).some((i) => i.fileName === `${id}.zip`));
}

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
  if (!isFirefox) await (await page.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'default' });
  await page.goto(`${origin}/`);
  return page;
}

/** Clicks the link, accepts the app's Download File window and compares the finished file. */
async function downloadInApp(id) {
  const page = await openSite();
  await page.click(`#${id}`);
  return acceptInApp(id);
}

async function acceptInApp(id) {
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
  await settings({ downloads: { defaultDir: appDownloads }, capture: { formDownloads: false } });
  await launch();
  console.log(`  ${await browser.version()}`);

  await step('the extension connects to the app', () =>
    until(async () => (await invoke('integration_status')).connected, 20000, 'extension hello'));
  await step('a link download is taken over, with its referrer', async () => {
    const item = await downloadInApp('link');
    assert.ok(item.referer?.startsWith(origin), `referrer: ${item.referer}`);
  });
  await step('a download behind a login cookie works, as this browser', async () => {
    await downloadInApp('cookie');
    assert.match(agents.at(-1), isFirefox ? /Firefox\// : /Chrome\//);
  });
  await step('a form download stays in the browser while the option is off', async () => {
    await (await openSite()).click('#form');
    await until(async () => existsSync(join(browserDownloads, 'form.zip')), 15000, 'the browser saving the file');
    assert.deepEqual(posts.map((p) => p.method), ['POST']);
    assert.equal(await appPage('capture'), null);
  });
  await step('a form download is taken over while the option is on', async () => {
    await settings({ capture: { formDownloads: true } });
    await launch();
    posts.length = 0;
    await downloadInApp('form');
    assert.deepEqual(posts.map((p) => p.method), ['POST', 'POST']);
    // The second one is the app's: with the form's type and the page it came from.
    assert.equal(posts[1].type, 'application/x-www-form-urlencoded');
    assert.equal(posts[1].origin, origin);
  });
  await step('a site excluded in Settings is left to the browser', async () => {
    await settings({ capture: { excludedSites: ['127.0.0.1'] } });
    await launch();
    await (await openSite()).click('#excluded');
    await keptByBrowser('excluded');
    await settings({ capture: { excludedSites: [] } });
  });
  await step('a browser turned off in Settings keeps its downloads', async () => {
    const toggle = () => inBrowserSettings((d) => d.getByRole('checkbox', { name: `Take over downloads from ${displayName}` }).click());
    await toggle();
    await until(async () => (await captureSettings()).disabledBrowsers.includes(name), 5000, 'the switch being saved');
    await launch();
    await (await openSite()).click('#off');
    await keptByBrowser('off');
    await toggle();
    await until(async () => (await captureSettings()).disabledBrowsers.length === 0, 5000, 'the switch being saved');
  });
  await step('holding the bypass key leaves a download to the browser', async () => {
    await settings({ capture: { bypassKey: 'shift' } });
    await launch();
    const page = await openSite();
    await page.keyboard.down('Shift');
    await sleep(300);
    await page.click('#bypass');
    await sleep(300);
    await page.keyboard.up('Shift');
    await sleep(3000);
    assert.equal(await appPage('capture'), null, 'the app opened its window');
    assert.ok(!(await items()).some((i) => i.fileName === 'bypass.zip'));
  });
  await step('with "only with the key", a plain click stays and a keyed click is taken', async () => {
    await settings({ capture: { bypassKey: 'shift', holdToCapture: true } });
    await launch();
    await (await openSite()).click('#plain');
    await keptByBrowser('plain');
    const page = await openSite();
    await page.keyboard.down('Shift');
    await sleep(300);
    await page.click('#keyed');
    await sleep(300);
    await page.keyboard.up('Shift');
    const capture = await until(() => appPage('capture'), 15000, 'capture window');
    await capture.getByRole('button', { name: 'Cancel' }).click();
    await settings({ capture: { holdToCapture: false } });
  });
  await step('the file type and minimum size rules leave other downloads to the browser', async () => {
    const before = await captureSettings();
    await settings({ capture: { extensions: ['iso'], mimeTypes: [] } });
    await launch();
    await (await openSite()).click('#type');
    await keptByBrowser('type');
    await inBrowserSettings(async (d) => {
      const box = d.getByRole('textbox', { name: /content types/ });
      await box.fill('application/zip');
      await box.blur();
    });
    await until(async () => (await captureSettings()).mimeTypes.join() === 'application/zip', 5000, 'the types being saved');
    await launch();
    await downloadInApp('mime');
    await settings({ capture: { extensions: before.extensions, mimeTypes: before.mimeTypes, minSizeKb: 10240 } });
    await launch();
    await (await openSite()).click('#small');
    await keptByBrowser('small');
    await settings({ capture: { minSizeKb: before.minSizeKb } });
  });
  // Firefox automation can't allow an add-on into private windows.
  if (!isFirefox) {
    await step('a private window is left alone unless turned on', async () => {
      const inPrivate = async (id) => {
        const page = await (await browser.createBrowserContext()).newPage();
        await (await page.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'default' });
        await page.goto(`${origin}/`);
        await page.click(`#${id}`);
      };
      await settings({ capture: { privateWindows: false } });
      await launch();
      await inPrivate('secret');
      await sleep(4000);
      assert.equal(await appPage('capture'), null, 'the app opened its window');
      assert.ok(!(await items()).some((i) => i.fileName === 'secret.zip'));
      await settings({ capture: { privateWindows: true } });
      await launch();
      await inPrivate('private');
      const capture = await until(() => appPage('capture'), 15000, 'capture window');
      await capture.getByRole('button', { name: 'Start download' }).click();
      await until(async () => (await items()).some((i) => i.fileName === 'private.zip' && i.status === 'completed'), 30000, 'private download');
      await settings({ capture: { privateWindows: false } });
    });
  }
  await step('an address already downloading is asked about, even with the window off', async () => {
    await settings({ general: { showCaptureDialog: false } });
    await launch();
    await (await openSite()).click('#slow');
    await until(async () => (await items()).find((i) => i.fileName === 'slow.zip'), 15000, 'the first copy');
    await (await openSite()).click('#slow');
    const capture = await until(() => appPage('capture'), 15000, 'the question');
    await capture.getByText('already in the list').waitFor({ timeout: 5000 });
    await capture.getByRole('button', { name: 'Show it instead' }).click();
    await until(() => appPage('details'), 10000, 'details of the first copy');
    assert.equal((await items()).filter((i) => i.fileName.startsWith('slow')).length, 1);
    await (await appPage('details')).close().catch(() => undefined);
  });
  await step('five downloads at once arrive once each', async () => {
    const ids = [1, 2, 3, 4, 5].map((n) => `many${n}`);
    const pages = [];
    for (const _ of ids) pages.push(await openSite());
    // One click after another without waiting for any download: a hidden tab can't be clicked.
    for (const [i, id] of ids.entries()) {
      await pages[i].bringToFront();
      await pages[i].click(`#${id}`);
    }
    const done = await until(async () => {
      const got = (await items()).filter((i) => i.fileName.startsWith('many'));
      return got.length >= 5 && got.every((i) => i.status === 'completed') ? got : null;
    }, 60000, 'five downloads');
    await sleep(2000);
    assert.deepEqual(done.map((i) => i.fileName).sort(), ids.map((id) => `${id}.zip`));
    for (const item of done) assert.equal(sha(readFileSync(join(item.saveDir, item.fileName))), sha(files[item.fileName.slice(0, -4)]));
  });
  await step('a crashed native host is replaced', async () => {
    assert.ok(killTestHosts() > 0, "the test browser's native host was running");
    await sleep(1500);
    await (await openSite()).click('#after');
    await until(async () => (await items()).some((i) => i.fileName === 'after.zip' && i.status === 'completed'), 30000, 'download after the crash');
  });
  await step('a broken registration is repaired from Settings', async () => {
    const keyOf = (root) => `HKCU\\Software\\${root}\\NativeMessagingHosts\\com.tmdm.host`;
    const key = keyOf(registryRoot);
    // Without its keys, what does the extension show? Brave also falls back to Chromium's key.
    // Edge and Firefox look in more places than a test should clear.
    const flagged = name === 'chrome' || name === 'brave';
    execFileSync('reg', ['delete', key, '/f'], { stdio: 'ignore' });
    if (name === 'brave') {
      try {
        execFileSync('reg', ['delete', keyOf('Chromium'), '/f'], { stdio: 'ignore' });
      } catch {
        /* the app registers it only where Chromium or Chrome for Testing is installed */
      }
    }
    if (flagged) {
      await launch();
      await until(async () => (await badge()) === '!', 15000, 'the "!" on the toolbar button');
    }
    await inBrowserSettings(async (d, main) => {
      const shot = process.env.TMDM_E2E_SHOT;
      if (shot) {
        await main.screenshot({ path: shot });
        await d.getByRole('checkbox', { name: /form downloads/ }).scrollIntoViewIfNeeded();
        await main.screenshot({ path: shot.replace(/\.png$/, '-end.png') });
      }
      await d.getByRole('button', { name: 'Repair integration' }).click();
    });
    await until(async () => execFileSync('reg', ['query', key], { stdio: 'pipe' }), 10000, 'the registry key');
    if (flagged) {
      await launch();
      await sleep(1000);
      assert.equal(await badge(), '');
    }
  });
  await step('a download starts the app when it is closed', async () => {
    await settings({ general: { showCaptureDialog: true } });
    await app.close();
    const old = appPid();
    process.kill(old);
    await until(async () => !isRunning(old), 15000, 'the app closing');
    await until(() => fetch(`${appUrl}/json`).then(() => false, () => true), 30000, 'its window processes ending');
    // Connecting doesn't start the app; the download is what has to.
    await launch();
    await (await openSite()).click('#closed');
    await until(async () => connect(), 30000, 'the app starting');
    await until(() => appPage('main'), 15000, 'main window');
    await acceptInApp('closed');
    assert.notEqual(appPid(), old, 'the app was not started again');
    // Read again from disk after the restart: the private window's download was never written.
    assert.ok(!(await items()).some((i) => i.fileName === 'private.zip'));
  });
  await step('the browser keeps the download when the app cannot be started', async () => {
    await app.close();
    const old = appPid();
    process.kill(old);
    await until(async () => !isRunning(old), 15000, 'the app closing');
    // The host starts whatever TMDM_APP_PATH names; here that is nothing.
    await launch({ TMDM_APP_PATH: join(tmp, 'no-app.exe') });
    await (await openSite()).click('#lost');
    const path = join(browserDownloads, 'lost.zip');
    await until(async () => existsSync(path) && sha(readFileSync(path)) === sha(files.lost), 30000, 'the browser saving lost.zip');
    assert.equal(appPid(), old, 'the app was started after all');
  });
} finally {
  await browser?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
  site.close();
  // Profiles and test files are large; the browser lets go of them a moment after closing.
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    console.log(`  (left behind: ${tmp})`);
  }
}
console.log(failed ? `${name} e2e: ${failed} failed` : `${name} e2e PASSED`);
process.exitCode = failed ? 1 : 0;
