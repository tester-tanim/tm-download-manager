# Features

`[x]` means the feature was run and checked. Code that exists but has not been run stays `[ ]`.
Engine items are so far checked through the engine's tests and command-line example, not the UI.
The number in brackets is the milestone that delivers it.

## A. Download engine [1]
- [x] HTTP and HTTPS downloads
- [x] FTP and FTPS downloads [6]
- [x] Up to 32 connections per file, each a separate connection
- [x] Dynamic segmentation (idle connection takes half of the largest remaining part)
- [x] Pause and resume after app restart or crash
- [ ] Resume after sleep and network loss
- [x] Validate size, ETag, Last-Modified with `If-Range`
- [x] Checkpoint only after data is flushed
- [x] Detect server connection limits, lower the count, remember per host
- [x] Retries with backoff
- [x] Write straight into the final file (NTFS sparse), free-space check
- [x] Speed limit: global, live
- [ ] Speed limit: per queue, live
- [x] Speed limit: per download, live
- [x] Mirrors
- [ ] Refresh download address
- [ ] Basic, Digest, NTLM login
- [ ] System, HTTP, SOCKS5 proxy
- [ ] Proxy for all sites or listed sites only
- [x] MD5, SHA-1, SHA-256 verification
- [x] Use server timestamp

## B. Video, audio and streams [4]
- [x] YouTube and other yt-dlp sites: MP4 up to 8K/HDR (run up to 4K; 8K and HDR not tried)
- [x] Audio only (MP3 and other formats)
- [x] Quality and codec choice
- [x] Subtitles (embedded, SRT, VTT)
- [x] Audio language (a test stream; no multi-language site tried)
- [x] Chapters, thumbnail, metadata
- [ ] SponsorBlock
- [x] Playlists (numbered, own folder)
- [x] Download part of a video (time range or chapter)
- [x] HLS streams
- [x] DASH streams
- [x] AES-128 HLS
- [x] TS and MKV to MP4 without re-encoding
- [x] File name templates
- [ ] Cookies from browser
- [x] DRM content refused

## C. Torrents [6]
Skipped at your request (2026-12-27).

- [ ] Magnet links and `.torrent` files
- [ ] File selection
- [ ] Peers and pieces view
- [ ] Extra trackers, listening port, proxy
- [ ] Watched folder
- [ ] Own save folder

## D. Organising
- [x] Categories with extension rules and folders [2]
- [x] Custom categories [2]
- [x] Multiple queues: concurrency, order, speed limit [5]
- [x] Scheduler: once, daily, weekdays; start and stop time [5]
- [ ] Scheduler wakes the computer [5] (built; not tried on a sleeping PC)
- [ ] Finish actions: nothing, sound, exit, lock, sleep, hibernate, shut down, command [5] (built; only exit and command tried)
- [x] Cancellable countdown [5]
- [x] Site grabber: depth, scope, filters, login, robots.txt, projects [5]
- [x] Batch download from patterns or pasted list [5]
- [ ] Clipboard monitor [5] (built; not tried in the app)
- [x] Duplicate detection: keep both, overwrite, ask [5]
- [x] Trash and restore [5]
- [x] Download again [5]
- [x] Statistics: today, 7 days, 30 days, all time, top sites, by category [5]
- [x] Export and import of list and settings [5]

## E. After download and tools [7]
- [x] Extract ZIP, RAR, 7z
- [x] Password list, delete archive option
- [x] Look inside a ZIP and download one file
- [x] Convert pictures, music, video
- [x] Make a file smaller to a target size
- [x] Pack into ZIP
- [x] Open when finished (never programs or scripts)
- [x] Antivirus scan: Defender or custom command

## F. Interface
- [ ] Virtualized table: columns, sorting, search, filters, multi-select [2]
- [ ] Drag and drop [2]
- [x] Add URL window [2]
- [x] Download File dialog [2]
- [x] Details: live connections, file map, speed graph [2]
- [x] Completion dialog [2]
- [ ] Mini window [10]
- [ ] Floating drop zone [10]
- [x] Sidebar, bottom details pane, status bar [2]
- [ ] Context menus, keyboard shortcuts [2]
- [x] Dark, light, system themes [2]
- [ ] Accent colours, glass effect [10]
- [ ] Comfortable or compact rows, interface size, reduced motion [10]
- [x] Original look [2]
- [ ] Tray with idle and downloading icons [2]
- [ ] Start with Windows, start minimized, close to tray [2]
- [x] Single instance [2]
- [ ] Notifications [2]
- [ ] Custom sounds [10]
- [ ] First-run setup guide [10]
- [ ] Searchable settings [10]
- [ ] In-app help, "What's new" [10]
- [ ] Languages with system detection: English [2], Bangla [10]
- [ ] Arabic, Persian (RTL, Solar Hijri) [10]
- [ ] Chinese (Simplified, Traditional), Czech, French, German, Greek, Spanish [10]
- [ ] Armenian, Italian, Indonesian, Japanese, Polish, Portuguese (Brazil), Russian, Turkish, Vietnamese [10]

## G. Browser extension [3]
- [x] Chrome
- [x] Edge
- [x] Brave
- [ ] Opera
- [ ] Vivaldi
- [x] Firefox
- [x] Take over downloads with cookies, referrer, user agent, POST data
- [x] Bypass key and "only with key" mode
- [x] "Download video" button over players [4]
- [x] Popup listing detected streams with qualities [4]
- [x] Right-click: download link
- [x] Right-click: download all links, images, videos
- [x] Rules: file types, MIME types, minimum size, excluded and hidden sites
- [x] Minimum video duration rule [4]
- [x] Connection status, launch app if closed
- [x] "Repair integration" button
- [x] Browser continues the download if the app cannot take it

## H. AI agents and command line [8]
- [ ] MCP server, off by default
- [ ] CLI, off by default
- [ ] add, list, get, wait, pause, resume, remove from list, queues, speed limit, statistics, show window
- [ ] `--json` output
- [ ] These commands never delete files

## I. TM Send [9]
- [ ] Send files, folders, text (LocalSend compatible)
- [ ] Discovery, add by address, accept/decline, PIN, trusted devices, history
- [ ] Off by default, no cloud

## J. Updates and packaging [11]
- [ ] Per-user installer without admin rights
- [ ] MSI for all users
- [ ] Portable ZIP
- [ ] Signed auto-update from the user's GitHub releases
- [ ] No ads, accounts or telemetry

## K. Reliability, control and extras

### Engine [1]
- [ ] Recover from disk write errors and a full disk (pause, explain, resume)
- [ ] Configurable buffer size
- [ ] Choose the network interface
- [x] IPv4/IPv6 fallback
- [x] Automatic range detection with single-connection fallback
- [x] Verify size and known checksums after completion

### Database and recovery [2]
- [x] Versioned migrations
- [x] Automatic backup, corruption detection and restore
- [ ] Atomic transactions, safe concurrent access
- [ ] No duplicate records, integrity checks
- [x] Recover unfinished downloads and previous session after crash or power loss

### Download management [2]
- [x] History and activity timeline
- [x] Recently completed
- [x] Search names and URLs
- [ ] Retry from context menu
- [ ] Drag and drop URLs
- [ ] Download priority
- [ ] Advanced filters and sorting
- [ ] Resource limit on concurrent downloads

### Background running [2]
- [x] Downloads continue in the tray process with the window closed (no Windows service)

### Browser [3]
- [x] Detect installed browsers; install native host automatically
- [x] Per-browser settings
- [x] Many captures at once without duplicates
- [x] Recover after communication failure
- [x] Private windows only if enabled; never save their cookies or history
- [x] Store packages for Chrome, Edge, Mozilla, with publishing steps

### Video [4]
- [x] Remember last choices, preferred format and subtitle languages
- [x] Audio presets
- [x] Channel downloads
- [x] Selective playlist items
- [x] Automatic tagging
- [x] Video jobs use normal queues
- [ ] Refresh expired media URLs

### Organising [5]
- [x] Folder rules by extension and site
- [x] Import lists from other download managers
- [x] Export history to CSV and JSON
- [x] Download link checker
- [x] Bandwidth monitor, history, dashboard

### Torrents [6]
Skipped at your request (2026-12-27).

- [ ] Download and upload limits, global and per torrent
- [ ] DHT, PEX, LSD (off for private torrents)
- [ ] Seeding management with ratio and time limits
- [ ] Priority
- [ ] Resume after restart

### Interface [10]
- [ ] Customizable toolbar, columns, widths, shortcuts
- [ ] Accessibility: keyboard only, screen reader, contrast
- [ ] Multiple monitors; remember window position and size
- [ ] Configurable notifications
- [ ] Clear empty and error states
- [ ] Choose download folder on first run
- [ ] Scheduled theme switching
- [ ] QR code for a download link
- [ ] Cloud drive links only where a direct download is offered
- [ ] Optional app password (locks the interface; does not encrypt files)

### Releases [11]
- [ ] Automatic version numbers and release notes
- [ ] Stable, beta, development channels
- [ ] Signature-verified updates with rollback
- [ ] Upgrades keep history
- [ ] Portable data stays in its folder
- [ ] Uninstall with optional data removal
- [ ] Automated GitHub Actions release builds

## L. Engineering specification

### Architecture [0 design, 1-2 build]
- [x] `docs/ARCHITECTURE.md` written before coding
- [ ] Batched progress events, no UI polling

### Process lifecycle [2]
- [x] Window closed or minimized: downloads continue
- [ ] UI restarted or view crashes: downloads not interrupted
- [x] Normal exit: save checkpoints, stop safely
- [ ] Windows shutdown or restart: checkpoint, recover on next launch
- [x] Application crash: recover unfinished downloads

### Engine [1]
- [x] Connection limit per host
- [x] Redirect chains with correct cookie and login handling
- [ ] Offer address refresh on expired links and HTTP 401/403
- [x] Validate every `Content-Range`
- [x] Handle wrong or inconsistent content lengths
- [x] Detect a file changing during a segmented download
- [x] Verify assembled files
- [ ] Retry policy per download
- [ ] Connect and read timeouts

### Database [2]
- [ ] Commit a checkpoint only after file data is flushed
- [ ] Configurable backup retention, verified backups, restore from Settings
- [ ] Export and import settings separately from history

### Browser [3]
- [x] Same URL already downloading: ask what to do
- [x] Pass POST bodies and custom headers safely
- [x] Disable capture per site
- [x] Native host compatibility check after browser updates; recover if it crashes
- [x] Delete stored cookies and login data once unused, and on removal

### Video [4]
- [x] Clear messages for geo-restricted or unavailable media (a private video was tried; a geo-blocked one was not)
- [x] Merge separate audio and video
- [x] Container and codec compatibility check
- [x] Resume where the source allows
- [x] Estimated size
- [x] Video history

### Files [7]
- [x] Detect archive type by content
- [x] Preview before extracting
- [x] Keep folder structure
- [x] Stream large archives
- [x] Handle name conflicts
- [x] Configurable antivirus policy

## Security (from milestone 1)
- [x] Loopback only, 256-bit token, constant-time compare, `Host` check, no permissive CORS
- [x] Cookies and tokens only to their own host; never logged
- [x] Passwords stored with Windows DPAPI
- [x] Path traversal blocked in names and archives (torrents are skipped); unpacked size limit
- [x] `Zone.Identifier` on downloads; never run a downloaded file automatically
- [x] Names and URLs shown as text, never HTML
- [x] Symlink, reparse point and decompression bomb protection
- [ ] Secure temporary files
- [ ] Custom commands only as configured; no shell built from names or URLs
- [x] `cargo audit` and `npm audit` in CI

## Testing
- [x] Local test server (throttle, drops, no ranges, redirects, login, connection limits)
- [ ] SHA-256 of every test download compared with the source
- [x] Resume after killing the app, changed file on server
- [ ] HLS/DASH, torrents, hostile file names
- [x] API rejects wrong token or `Host`
- [x] `cargo test`, `cargo clippy`, UI tests
- [x] Extension end to end in Chrome and Firefox
- [ ] GitHub Actions: build, test, release
- [x] Multiple downloads with different connection counts, several from one host
- [ ] Expired cookies, HTTP 429 and 416
- [ ] Interrupted transactions, exit while writing, corrupted and partial files
- [ ] Windows sleep and wake; upgrade while downloads are active
- [ ] Network interruption, low disk space, 10 GB+ files
- [ ] Thousands of records, 24-hour stability run
- [ ] Memory leak checks, CPU and RAM benchmarks
- [ ] Fuzz URL parsing, HTTP responses, archive extraction
- [ ] Browser compatibility, Windows 10 and 11, clean install, upgrade, security regressions
