# Plan: TM Download Manager

The specification is [download-manager-prompt (1).md](download-manager-prompt%20(1).md). It is frozen.
New ideas go to [docs/BACKLOG.md](docs/BACKLOG.md). Design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
Progress per feature: [FEATURES.md](FEATURES.md).

## How the code is produced

The Prism reference (`../prism-reference`, MIT, commit `849ec12`) may be reused. Its engine, test
server, core, native host and extension are adapted here (renamed, re-branded, out-of-scope parts
removed, missing requirements added). The UI look, icons, artwork and sounds are original.
Attribution is in [THIRD_PARTY.md](THIRD_PARTY.md).

Some core code for later milestones (video, torrents) arrives together with the core because the
download manager depends on it. A feature is ticked only after it has been run in its own
milestone, not because its code is present.

## Milestones

| # | Scope | Done when | State |
|---|---|---|---|
| 0 | Workspace, lint, CI, design docs | Empty Tauri window opens, CI steps pass locally | done |
| 1 | Engine and test server (A) | SHA-256 matches in every case, including kill and resume | done |
| 2 | App core and main window (D, F basics) | Add, pause, resume, restart, finish from the UI | done |
| 3 | Browser integration (G without video) | Chrome, Edge, Firefox capture; browser keeps the file if the app fails | done |
| 4 | Video and streams | MP4 and MP3 work; HLS (plain, AES-128) and DASH play | |
| 5 | Organising (rest of D) | Scheduled queue starts and stops on time; countdown cancels | |
| 6 | FTP and torrents | Multi-connection FTP resumes; a Linux ISO torrent completes with file selection | |
| 7 | After download (E) | Each archive type extracts; zip-slip is blocked | |
| 8 | AI agents and CLI | Every command works; all refused while off | |
| 9 | TM Send | Transfers both ways with the LocalSend phone app | |
| 10 | Polish | 5,000 items scroll smoothly; Bangla and RTL not clipped | |
| 11 | Release | Clean Windows 11 installs, updates, uninstalls | |

Milestones 0 to 3 are the usable download manager. Later ones start only after those pass.

## Next step

First check what is listed under "Not verified yet (app)" (milestone 2): milestones 0 to 3 must
pass before later ones start.

Milestone 4: video and streams. yt-dlp, ffmpeg and Deno from their official releases with checksum
checks; the video button and popup; HLS and DASH.

Milestone 3 is done. `npm run e2e:chrome|edge|brave|firefox` (in `extension/`) checks it against
the real app, and `npm run e2e` against a mock app.

To run the app without the dev server: `npm run tauri build -- --debug --no-bundle` in `app/`,
then start `tmdm.exe` from the Cargo target folder. A later `cargo build` turns that file back
into the version that needs `npm run dev`. `tauri-plugin-dialog` is held at 2.7 on both sides:
2.9 needs Rust 1.94 and the workspace says 1.88.

## Not verified yet (browser)

- Opera and Vivaldi (not installed).
- Right-click menus: the entries exist and do their job against the mock app; nobody has clicked
  them by hand.
- Firefox loads the extension as a temporary add-on, so a signed install is not tested. Private
  windows are not tested there (automation can't allow the add-on into them; unit tests cover it).
- The stores: packages and steps are in [docs/STORE.md](docs/STORE.md), nothing is submitted.
- The host check after a browser update was tried by removing the registration, not by updating a
  browser.
- "Rules" stays unticked: hiding the video button on chosen sites comes with the button (4).

Limits:

- Per-browser settings are one switch per browser. Forks such as Waterfox follow Firefox.
- Private windows (off by default): single downloads only, gone from the list after a restart.
- Form (POST) downloads are off by default (Settings > Browsers), because the app has to send the
  form a second time. The browser hands extensions the fields without their order; a one-time token
  makes the app's download fail after the browser's was cancelled; file upload forms stay in the
  browser.

## Not verified yet (engine)

- NTLM login against a real server, proxies against a real proxy, connect timeout, sleep and wake.
- Full disk and write errors: pause, explain, resume (needs the core).

## Not verified yet (app)

- Tray menu and tray icon change, notifications, drag and drop.
- Keyboard shortcuts other than Delete.
- Start minimized setting, Properties dialog, table sorting and filters, multi-select.
- Windows shutdown or sign-out while downloading.
- Restore, import and export from the Settings screen.

## Needed from the user (none blocks milestones 0 to 4)

- GitHub repository for releases and auto-update (milestone 11). `gh` is not installed.
- A phone with LocalSend (milestone 9) and a clean Windows 11 VM (milestone 11).
