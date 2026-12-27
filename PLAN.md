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
| 3 | Browser integration (G without video) | Chrome, Edge, Firefox capture; browser keeps the file if the app fails | |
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

Milestone 3: browser integration. Native host and registry entries, then the extension
(Chromium first, then Firefox), the repair button, per-site settings and private windows.

## Not verified yet (engine)

- NTLM login against a real server, proxies against a real proxy, connect timeout, sleep and wake.
- Full disk and write errors: pause, explain, resume (needs the core).

## Not verified yet (app)

- Tray menu and tray icon change, notifications, drag and drop, keyboard shortcuts.
- Start minimized setting, Properties dialog, table sorting and filters, multi-select.
- Windows shutdown or sign-out while downloading.
- Backup, restore, import and export from the Settings screen.

## Needed from the user (none blocks milestones 0 to 2)

- Firefox is not installed. It is needed for the milestone 3 end-to-end test. Ask before installing.
- GitHub repository for releases and auto-update (milestone 11). `gh` is not installed.
- A phone with LocalSend (milestone 9) and a clean Windows 11 VM (milestone 11).
