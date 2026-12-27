# TM Download Manager browser extension

One TypeScript source, two builds: Chromium (Chrome, Edge, Brave, Opera, Vivaldi) and Firefox,
both Manifest V3.

## Build

Node 24 and npm 11 or newer.

```sh
npm ci
npm run build
```

The output is in `build/`: `chromium/`, `firefox/` and a zip of each, plus
`tmdm-chromium-store.zip` for the Chrome and Edge stores (the same build without `key`).
`node build.mjs --dev` builds unminified with source maps.

## Load it

- **Chromium:** `chrome://extensions` (or `edge://`, `brave://`), turn on Developer mode,
  **Load unpacked**, pick `build/chromium`.
- **Firefox:** `about:debugging` > This Firefox > **Load Temporary Add-on**, pick
  `build/firefox/manifest.json`. It is gone after a restart: release Firefox installs only signed
  add-ons (see [docs/STORE.md](../docs/STORE.md)).

The app registers its native messaging host for the installed browsers each time it starts.
Settings > Browsers shows the state and has **Repair integration**.

## IDs

`identity.json` holds the public key that fixes the unpacked Chromium ID, that ID, and the Firefox
ID. The native host serves only those (and `STORE_EXTENSION_IDS`) in
`crates/native-host/src/lib.rs`, so change both together.

## Tests

```sh
npm run typecheck
npm test            # unit tests
npm run e2e         # Playwright's Chromium against a mock app
```

`npm run e2e` needs the built extension and `TMDM_HOST_EXE=<path to tmdm-native-host.exe>`.

`npm run e2e:chrome`, `e2e:edge`, `e2e:brave` and `e2e:firefox` run the extension in that installed
browser against the real app. Before each: `cargo build -p tmdm-app -p tm-native-host`, start the UI
dev server (`npm run dev` in `app/`, for a debug build), and start the app with a fresh data folder:

```sh
TMDM_DATA_DIR=<empty folder> WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 tmdm.exe
TMDM_APP_DATA=<the same folder> npm run e2e:chrome
```

Run these on a development machine only: they stop the app, end every `tmdm-native-host.exe`, and
rewrite the browser's native messaging registry key.

## Protocol (version 1)

Browser ⇄ `com.tmdm.host` (native messaging) ⇄ app (`POST /v1/message` on 127.0.0.1, with a bearer
token from the app's `ipc.json`). The fields of every message are typed in
[src/shared/protocol.ts](src/shared/protocol.ts).

- A request is `{ id, type, noLaunch?, ... }`. The reply carries the same `id` and is
  `{ ok: true, ... }` or `{ ok: false, error: { code, message } }`.
- The host starts the app if it isn't running, unless the request says `noLaunch`.
- Replies to the browser are under 1 MiB.

| `type` | What it does |
|---|---|
| `hello` | Says who is calling; the reply carries the app's capture rules |
| `status` | Whether the app is running and capture is on |
| `open` | Shows the app's window |
| `download` | Offers one download |
| `batch` | Offers a list of links, images or videos to pick from |
| `video`, `probeVideo`, `probeStream` | Video and stream downloads |
| `hostPing` | Answered by the host itself: its version |

**`download` must never lose a file.** The extension keeps the browser's download until the app
answers `accepted: true`. On `accepted: false`, on an error or after 20 seconds, the browser carries
on. `reason` says why the app declined: `browserOff`, `browserOnly` (the server lets only the
browser in), `holdToCapture`, `minSize`, `privateWindow` or `late` (past the request's `deadline`).
