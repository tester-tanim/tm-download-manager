# Architecture

## 1. Processes

```mermaid
flowchart LR
  subgraph Browser
    EXT[Extension<br/>MV3 service worker]
  end
  EXT <-- stdio, length-prefixed JSON --> NH[tmdm-native-host]
  CLI[CLI / MCP client] --> NH
  NH -- HTTP 127.0.0.1:port, bearer token --> IPC
  subgraph APP[tmdm.exe: one process, lives in the tray]
    UI[React UI in WebView2] <-- invoke / events --> SHELL[Tauri shell]
    SHELL --> MGR[core::manager]
    IPC[core::ipc] --> MGR
    MGR --> DB[(SQLite, WAL)]
    MGR --> ENG[engine]
  end
  ENG --> NET((Servers))
```

- **One app process** owns every download. The window is only a view: closing it or a WebView
  crash does not touch running jobs. There is no Windows service.
- **The native host** is a short-lived relay started by the browser. It holds no state. It reads
  `ipc.json` (port, token) from the data folder, checks that the server on that port really is the
  app (HMAC challenge), and starts the app if it is not running.

## 2. Crates

| Path | Package | Role | May depend on |
|---|---|---|---|
| `crates/engine` | `tm-engine` | Segmented HTTP/FTP, HLS/DASH, resume, limits. No UI, no database. | none of ours |
| `crates/core` | `tm-core` | Manager, database, queues, scheduler, grabber, video, torrents, IPC | engine, native-host (lib) |
| `crates/native-host` | `tm-native-host` | Browser bridge, MCP server, CLI, browser registration | none of ours |
| `crates/testserver` | `tm-testserver` | Configurable HTTP/FTP server with faults | none of ours |
| `app/src-tauri` | `tmdm-app` | Tauri shell: commands, events, windows, tray | core |
| `app/src` | | React UI | |
| `extension` | | One TypeScript source, Chromium and Firefox builds | |

## 3. API between the layers

### 3.1 UI to shell
The UI calls Tauri commands (`invoke`) and never polls. Commands are thin: validate, call the
manager, return. Groups: bootstrap, items (add, start, pause, remove, restore, redownload, update,
details), captures (confirm, cancel), queues, categories, settings, import/export, system (open,
show in folder).

### 3.2 Core to UI
The manager publishes `CoreEvent` on a broadcast channel. The shell forwards each as the Tauri
event `core`, tagged `{type, payload}`.

| Event | When |
|---|---|
| `itemsAdded`, `itemUpdated`, `itemsRemoved` | the list changed |
| `progress` | one batch for all running items, about 4 per second |
| `queuesChanged`, `categoriesChanged`, `settingsChanged` | configuration changed |
| `captureRequested`, `captureUpdated` | a download waits in the Download File dialog |
| `completed`, `failed` | completion dialog, notification |

If the UI falls behind and the channel drops events, it asks for `bootstrap` again.

### 3.3 Core to engine
`Engine::start(request, resume_state, limiters) -> DownloadHandle`. The handle pauses, cancels,
changes speed limit, connection count and URL, and returns progress snapshots, checkpoints and
events. The engine never reads or writes the database.

## 4. Task lifecycle

```mermaid
stateDiagram-v2
  [*] --> idle : added "later"
  [*] --> queued : added to a queue
  [*] --> connecting : started
  idle --> queued
  idle --> connecting
  queued --> connecting : queue slot free
  queued --> idle : queue stopped
  queued --> paused
  connecting --> downloading
  connecting --> retrying
  downloading --> retrying
  retrying --> downloading
  retrying --> connecting
  downloading --> processing : all bytes written
  connecting --> processing
  processing --> completed
  processing --> downloading : more parts to fetch
  connecting --> paused
  downloading --> paused
  retrying --> paused
  processing --> paused
  connecting --> failed
  downloading --> failed
  retrying --> failed
  processing --> failed
  paused --> connecting : resume
  paused --> queued
  paused --> idle
  failed --> connecting : retry
  failed --> queued
  failed --> idle
  completed --> idle : download again
  completed --> connecting : download again
  completed --> queued : download again
```

`queued`, `paused`, `failed` and `idle` hold no queue slot. `connecting`, `downloading`,
`retrying` and `processing` do. The table lives in `core::model` (`Status::can_become`) and is
covered by a test; the manager refuses, and logs, any other change.

## 5. Persistence and recovery

- SQLite in WAL mode, schema versioned in `meta`, changed only by forward migrations.
- **Checkpoint order:** take the engine's segment snapshot, flush file data to disk, then commit
  the snapshot in one transaction. Stored state never claims bytes that are not on disk. Running
  jobs are checkpointed about every 2 seconds.
- **Startup:** check database integrity (restore the newest good backup if it fails), then turn
  every item left in an active state into `paused`, and continue those the last session says were
  running.
- **Part files:** data goes into `<name>.tmpart` at its final offset (sparse), is verified, then
  renamed. On resume the request carries `If-Range`; a changed size or validator stops the
  download and asks to restart.

## 6. Shutdown

| Event | What happens |
|---|---|
| Window closed or minimized | Window hides; process stays in the tray |
| Exit from tray or menu | Checkpoint, pause jobs, wait up to 2 s, checkpoint, fold the WAL |
| Windows shutdown or restart | Same, within the time Windows gives; running list saved for next launch |
| Crash or power loss | Nothing runs; recovery happens at next startup from the last checkpoint |

## 7. Security

- IPC listens on `127.0.0.1` only, needs a 256-bit random token compared in constant time, rejects
  any other `Host`, sends no CORS headers.
- Cookies and authorization go only to the host they belong to, and are never logged. Stored
  secrets are encrypted with Windows DPAPI.
- File names from servers, torrents and archives are sanitized; writes never follow reparse points.
- Downloads get a `Zone.Identifier` stream. Nothing downloaded is ever run automatically.
