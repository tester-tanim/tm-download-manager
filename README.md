<p align="center">
  <a href="https://tester-tanim.github.io/tm-download-manager/"><img src="docs/img/banner.svg" width="100%" alt="TM Download Manager: downloads that don’t start over. Pause it, close the app or restart the computer, and it carries on from the same place."></a>
</p>

<p align="center">
  <a href="https://github.com/tester-tanim/tm-download-manager/releases/latest"><img src="docs/img/download-windows.svg" height="52" alt="Download for Windows"></a>
  &nbsp;
  <a href="https://github.com/tester-tanim/tm-download-manager/releases/latest"><img src="docs/img/download-linux.svg" height="52" alt="Download for Linux"></a>
</p>

<p align="center">
  <a href="https://tester-tanim.github.io/tm-download-manager/">Website</a> &nbsp;&nbsp;
  <a href="CHANGELOG.md">What’s new</a> &nbsp;&nbsp;
  <a href="https://github.com/tester-tanim/tm-download-manager/issues">Report a problem</a>
</p>

<p align="center">
  <a href="https://github.com/tester-tanim/tm-download-manager/releases/latest"><img src="https://img.shields.io/github/v/release/tester-tanim/tm-download-manager?label=version&color=1a37e8" alt="Latest version"></a>
  <a href="https://github.com/tester-tanim/tm-download-manager/actions/workflows/ci.yml"><img src="https://github.com/tester-tanim/tm-download-manager/actions/workflows/ci.yml/badge.svg?branch=main" alt="Result of the automatic checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-1a37e8" alt="MIT licence"></a>
</p>

TM Download Manager is a free, open-source download manager for Windows and Linux. It fetches a file
over up to 32 connections at once, saves videos in the quality you choose, and speaks 20 languages.
There are no ads and no account.

## See what every download is doing

Speed, time left and each connection are in one window. Files sort themselves into folders for
video, music, documents and more.

<p align="center">
  <img src="site/img/app.webp" width="900" alt="The main window: a list of downloads with their progress, and the eight connections of the selected one">
</p>

## Save a video in the quality you want

<table>
  <tr>
    <td width="46%">
      <p>With the browser extension, a download button appears on videos from YouTube and many other sites. Choose the quality by its size, or take only the sound as MP3.</p>
      <p>Paste a list of links or a playlist and choose one quality for everything. If you already have a video, the app says so before downloading it again.</p>
      <p>Subtitles, or only a part of the video, are in the same window.</p>
    </td>
    <td width="54%"><img src="site/img/video.webp" alt="The Download video window, listing qualities from 360p to 2160p with the size of each"></td>
  </tr>
</table>

## What else it does

| | |
|---|---|
| **Queues and schedules** | Start a queue at a set time, and have the computer sleep or shut down when it finishes. |
| **Speed limits** | For everything, for one queue or for a single download. |
| **Site grabber** | Looks through a website’s pages and lists the files of the types you ask for. |
| **Archives** | Extracts ZIP, RAR, 7z and TAR, and can download only the files you need from inside a ZIP. |
| **Convert and shrink** | Changes pictures, music and videos to another format, or makes a file fit a size you choose. |
| **Safety checks** | Scans finished files with Windows Defender or ClamAV, and compares checksums. |
| **HTTP, FTP and streams** | HTTP, HTTPS, FTP, FTPS, HLS and DASH, also through an HTTP or SOCKS5 proxy. |
| **Your own look** | Light and dark themes, accent colours, interface size, a mini window and a drop zone. |

<details>
<summary><b>All 20 languages</b></summary>

English, বাংলা, العربية, Čeština, Deutsch, Ελληνικά, Español, فارسی, Français, Հայերեն, Bahasa Indonesia,
Italiano, 日本語, Polski, Português (Brasil), Русский, Türkçe, Tiếng Việt, 简体中文, 繁體中文

</details>

## Install

Take the file for your system from the [latest release](https://github.com/tester-tanim/tm-download-manager/releases/latest).
All of them are for 64-bit Intel and AMD computers.

| System | File |
|---|---|
| **Windows** | `…x64-setup.exe`, or the `.msi` |
| **Ubuntu, Debian, Linux Mint** | `…amd64.deb` |
| **Fedora and other RPM systems** | `…x86_64.rpm` |

### Windows

Run the installer. Windows may say the publisher is unknown, because the installer isn’t signed with
a Windows certificate yet: choose **More info**, then **Run anyway**.

### Linux

Open a terminal in the folder with the file, and install it with one of these:

```sh
sudo apt install ./TM.Download.Manager_*_amd64.deb      # Ubuntu 22.04, Debian 12, or newer
sudo dnf install ./TM.Download.Manager-*.x86_64.rpm     # Fedora
```

Then start **TM Download Manager** from the applications menu.

### The browser extension

It comes with the app, on Windows and Linux.

1. In the app, open **Settings > Browsers** and choose **Open the extension folder**.
2. In Chrome, Edge or Brave, open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and pick the `chromium` folder.

New versions install from inside the app, with the arrow button at the top of its window. In Firefox
the extension can only be loaded until the browser restarts; [its README](extension/README.md)
says how.

## How it works

The browser hands a link to the app, and the app does the downloading. Closing the window doesn’t
stop anything: the app keeps running in the tray.

```mermaid
flowchart LR
  B["Browser extension"] --> H["Native host<br/>passes messages on"]
  H --> A["App<br/>queues, schedules, history"]
  A --> E["Engine<br/>up to 32 connections per file"]
  E <--> S(("Servers"))
  E --> D["Your folders"]
```

The app is written in Rust with [Tauri](https://tauri.app), and its window in React and TypeScript.
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details.

## Build it yourself

You need [Rust](https://rustup.rs), Node.js 24 and
[Tauri’s requirements](https://tauri.app/start/prerequisites/) for your system.

**Windows**, in PowerShell 7:

```powershell
git clone https://github.com/tester-tanim/tm-download-manager.git
cd tm-download-manager
npm ci --prefix extension
npm run build --prefix extension
./scripts/sidecar.ps1
cd app
npm ci
npx tauri build --config src-tauri/tauri.release.conf.json --config src-tauri/tauri.local.conf.json
```

**Linux:**

```sh
git clone https://github.com/tester-tanim/tm-download-manager.git
cd tm-download-manager
npm ci --prefix extension
npm run build --prefix extension
sh scripts/sidecar.sh
cd app
npm ci
npx tauri build --config src-tauri/tauri.release.conf.json --config src-tauri/tauri.local.conf.json
```

On Windows, `./scripts/ci.ps1` in the main folder runs every check that GitHub runs.

## Licence

Made by [Tanim](https://github.com/tester-tanim) and free to use, change and share under the
[MIT licence](LICENSE). Parts of it are adapted from
[Prism Download Manager](https://github.com/FortoGraphy/prism-download-manager), also MIT.
[THIRD_PARTY.md](THIRD_PARTY.md) lists that code and the other programs and fonts used.

Download only what you have the right to. Copy-protected videos can’t be downloaded.
