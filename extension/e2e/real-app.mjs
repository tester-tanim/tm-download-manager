// End-to-end against the REAL app: Chromium + unpacked extension + real tmdm-native-host
// + a running TM Download Manager. Windows only (registry + WebView2 DevTools).
//
// 1. Build: `npm run build` here, `cargo build -p tmdm-app -p tm-native-host`, and start the UI
//    dev server (`npm run dev` in app/) for a debug build.
// 2. Start the test server:  cargo run -p tm-testserver -- --port 18765
// 3. Start the app with a fresh data folder:  TMDM_DATA_DIR=<dir>
//    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 tmdm.exe
// 4. TMDM_APP_DATA=<dir> TMDM_HOST_EXE=<tmdm-native-host.exe> node e2e/real-app.mjs
//
// The download lands in the app's configured folder, so point that somewhere disposable first.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const extDir = resolve(here, '..', 'build', 'chromium');
const hostExe = process.env.TMDM_HOST_EXE ?? join(repo, 'target', 'release', 'tmdm-native-host.exe');
const dataDir = process.env.TMDM_APP_DATA;
const appPort = Number(process.env.TMDM_APP_CDP ?? 9222);
const testServer = process.env.TMDM_TESTSERVER ?? 'http://127.0.0.1:18765';
const chromePath = process.env.TMDM_E2E_CHROME_PATH;
const REG = 'HKCU\\Software\\Chromium\\NativeMessagingHosts\\com.tmdm.host';
assert.ok(dataDir, 'set TMDM_APP_DATA to the running app data dir');
assert.ok(existsSync(hostExe), 'build the native host first');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(100);
  }
}
const sha256 = (path) =>
  new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', fail);
  });

const size = 32 * 1024 * 1024;
const fileUrl = `${testServer}/file/browser-capture.zip?size=${size}&seed=77&throttle=6M`;
const site = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(`<!doctype html><title>TM Download Manager real e2e</title><a id="dl" href="${fileUrl}">Download browser-capture.zip</a>`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${site.address().port}`;

let previous = null;
try {
  previous = /REG_SZ\s+(.*)/.exec(execFileSync('reg', ['query', REG, '/ve'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))?.[1]?.trim() ?? null;
} catch {
  previous = null;
}
const tmp = mkdtempSync(join(tmpdir(), 'tmdm-real-'));
const app = await chromium.connectOverCDP(`http://127.0.0.1:${appPort}`);
/** The app window showing `view`; the shell tells each page which one it is. */
async function appPage(view) {
  for (const page of app.contexts().flatMap((c) => c.pages())) {
    const is = await page.evaluate(() => window.__TMDM_ROUTE__?.view ?? 'main').catch(() => null);
    if (is === view) return page;
  }
  return null;
}
const main = await appPage('main');
assert.ok(main, 'TM Download Manager main window not found over DevTools');
const invoke = (cmd, args) => main.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);

let context;
try {
  execFileSync(hostExe, ['register', '--browsers', 'chromium', '--manifest-dir', join(tmp, 'nm')], { env: { ...process.env, TMDM_DATA_DIR: dataDir } });
  assert.equal((await invoke('integration_status')).connected, false, 'start the app with a fresh data folder');
  context = await chromium.launchPersistentContext(join(tmp, 'profile'), {
    ...(chromePath ? { executablePath: chromePath } : { channel: 'chromium' }),
    headless: true,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
    env: { ...process.env, TMDM_DATA_DIR: dataDir },
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });

  // 1. hello reaches the real app (integration status records the contact).
  await until(async () => (await invoke('integration_status')).connected, 15000, 'extension hello');
  console.log('  ✔ extension → native host → TM Download Manager: hello received');

  // 2. Click a download link in the browser → TM Download Manager opens its capture window.
  await page.goto(`${origin}/`);
  const t0 = Date.now();
  await page.click('#dl');
  const capture = await until(() => appPage('capture'), 15000, 'capture window');
  console.log(`  ✔ link click opened TM Download Manager's Download File window in ${Date.now() - t0} ms`);
  await capture.getByRole('button', { name: 'Start download' }).click({ timeout: 10000 });

  // 3. The download finishes in TM Download Manager and the bytes match the server.
  const item = await until(async () => {
    const boot = await invoke('bootstrap');
    return boot.items.find((i) => i.fileName.startsWith('browser-capture') && i.status === 'completed');
  }, 60000, 'download completion');
  const path = join(item.saveDir, item.fileName);
  const got = await sha256(path);
  const want = createHash('sha256').update(Buffer.from(await (await fetch(fileUrl.replace('&throttle=6M', ''))).arrayBuffer())).digest('hex');
  assert.equal(got, want, 'downloaded file differs from the server content');
  assert.equal(item.referer?.startsWith(origin), true, `referer not forwarded: ${item.referer}`);
  console.log(`  ✔ download completed and SHA-256 matches (${got.slice(0, 16)}…), referer forwarded`);
  console.log('REAL E2E PASSED');
} finally {
  await context?.close().catch(() => undefined);
  await app.close().catch(() => undefined);
  site.close();
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    /* left for the system to clear */
  }
  try {
    if (previous === null) execFileSync('reg', ['delete', REG, '/f'], { stdio: 'ignore' });
    else execFileSync('reg', ['add', REG, '/ve', '/d', previous, '/f'], { stdio: 'ignore' });
  } catch {
    /* ignore */
  }
}
