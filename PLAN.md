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
| 4 | Video and streams | MP4 and MP3 work; HLS (plain, AES-128) and DASH play | done |
| 5 | Organising (rest of D) | Scheduled queue starts and stops on time; countdown cancels | done |
| 6 | FTP (torrents skipped, asked 2026-12-27) | Multi-connection FTP resumes | done |
| 7 | After download (E) | Each archive type extracts; zip-slip is blocked | done |
| 8 | AI agents and CLI | Dropped at the owner's request (2026-12-31) | removed |
| 9 | TM Send | Transfers both ways with the LocalSend phone app | |
| 10 | Polish | 5,000 items scroll smoothly; Bangla and RTL not clipped | |
| 11 | Release | Clean Windows 11 installs, updates, uninstalls | |

Milestones 0 to 3 are the usable download manager. Later ones start only after those pass.

## Next step

Milestone 9 (TM Send). Milestone 8 (AI agents and the command line) was dropped at the owner's
request and its code removed. Milestone 7 (after download, E) is built and
tested. Milestone 6 was FTP only: torrents are skipped at the owner's request. The items under "Not verified yet" below still need checking before a release. In-app
updates (J) are built, but installing one is still to be tried (see "Not verified yet (updates)").

The icons come from `app/src-tauri/icons/source*.svg`; `node scripts/icons.mjs` rebuilds them.

To run the app without the dev server: `npm run tauri build -- --debug --no-bundle` in `app/`,
then start `tmdm.exe` from the Cargo target folder. A later `cargo build` turns that file back
into the version that needs `npm run dev`. `rust-toolchain.toml` pins the Rust that both this PC
and CI use. `tauri-plugin-dialog` is held at 2.7 on both sides: 2.9 needs Rust 1.94 and the
workspace says 1.89.

## Releasing

1. Add a `## x.y.z` section to `CHANGELOG.md` (`### What's new`, `### Fixed`) and commit it.
2. `pwsh scripts/release.ps1 x.y.z` sets the version everywhere, commits and tags. Push with the
   command it prints.
3. The Release workflow builds and signs the `.exe` and `.msi` installers and puts them, with the
   update feed, the browser extension and those notes, in a release. It is a draft until every
   file is there, then it is published and installed copies are offered that version.

To try the update check locally: `scripts/sidecar.ps1`, then build with
`--config src-tauri/tauri.release.conf.json` and `TAURI_SIGNING_PRIVATE_KEY` set, and point a debug
build at a test feed with `TMDM_UPDATE_ENDPOINT`.

## Not verified yet (updates)

- Installing an update: the installer running, the restart, and downloads continuing afterwards.
- A release built by GitHub Actions and offered to an installed copy.
- Installing the MSI at all (it needs an administrator): it builds and holds the right actions,
  but neither an install, an update nor an uninstall of it was run.
- A portable copy (none is built yet) being sent to the releases page.
- No beta or development channel and no rollback yet (milestone 11).

## Not verified yet (video)

- 8K and HDR video, SponsorBlock, cookies from a real browser profile, a geo-blocked video,
  refreshing an expired media address.
- Audio language: tried on a test stream with two languages, not on a site.
- The popup's quality picker is tried in Chrome; Firefox runs the same code.

Limits:

- A part of a video is cut on the exact frame, so its picture is encoded again (H.264, or VP9 for
  WebM): long parts take a while, and HDR parts are untested.

## Not verified yet (browser)

- Opera and Vivaldi (not installed).
- Right-click menus: the entries exist and do their job against the mock app; nobody has clicked
  them by hand.
- Firefox loads the extension as a temporary add-on, so a signed install is not tested. Private
  windows are not tested there (automation can't allow the add-on into them; unit tests cover it).
- The stores: packages and steps are in [docs/STORE.md](docs/STORE.md), nothing is submitted.
- The host check after a browser update was tried by removing the registration, not by updating a
  browser.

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

## Not verified yet (FTP)

- IPv6 servers, and a real HTTP or SOCKS5 proxy (both proxy kinds were tested with small ones
  written for the tests).
- Servers that insist on TLS session reuse for data connections.

## Not verified yet (after download)

- A real threat found by Windows Defender: its clean and failed answers were seen, a threat was
  tried with a stand-in program. ClamAV isn't installed here.
- A RAR with hard links inside (the check for them is tested, no such archive was at hand).
- The file pickers for adding files and choosing the scanner program.
- HEIC and AVIF photos.

## Not verified yet (organising)

- Waking the computer from sleep for a scheduled start.
- The sound, lock, sleep, hibernate and shut down finish actions on this PC (the countdown and
  its Cancel were tried with the command action; exit was let run).
- The clipboard monitor in the running app.
- The folder picker of a site folder rule, and the file pickers of list import and export.

## Not verified yet (app)

- Tray menu and tray icon change, notifications, drag and drop.
- Keyboard shortcuts other than Delete.
- Start minimized setting, Properties dialog, table sorting and filters, multi-select.
- Windows shutdown or sign-out while downloading.
- Restore, import and export from the Settings screen.

## Needed from the user (none blocks milestones 0 to 4)

- Releases and auto-update use https://github.com/tester-tanim/tm-download-manager (public). Push
  after each milestone. `gh` is not installed.
- Before the first release, one repository secret (the repository's Settings tab > Secrets and
  variables > Actions): `TAURI_SIGNING_PRIVATE_KEY`, the contents of the signing key file in your
  `.tauri` folder. The key has no password, so `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` is not needed
  (GitHub won't store an empty one). Keep a copy of the key: without it installed copies can never
  be updated.
- A phone with LocalSend (milestone 9) and a clean Windows 11 VM (milestone 11).
