# Changelog

One `## x.y.z` section for each release, with `### What's new` and `### Fixed`. The section becomes the release notes on GitHub and the notes the app shows before updating. The Release workflow fails without it.

## 0.4.6

### Fixed

- Updating from inside the app no longer fails with "403 Forbidden" when GitHub's hourly limit is
  used up.

## 0.4.5

### Fixed

- After an update, the shortcuts on the desktop and in the Start menu show the current logo.
- The app, its file details and the installer say who made it.

## 0.4.4

### What's new

- Several videos at once: paste their links into "Batch download" and choose one quality, or audio
  only, for all of them. They download one after another unless you turn that off.
- The Download video window says when you already have the video, and opens it. In a playlist or a
  pasted list, what you already have is marked and left out unless you tick it.
- 1440p and 2160p can be chosen for a whole playlist.

### Fixed

- A YouTube video is recognised as the same one however its link is written (`youtu.be`, Shorts,
  with a time or a playlist in it).

## 0.4.3

### What's new

- An update button in the toolbar, always there: it looks for a new version, shows what it brings,
  and installs it.

### Fixed

- The update window shows what's new in the version it offers.

## 0.4.2

### Fixed

- YouTube: the list of qualities and sizes comes in about half the time, and usually at once: the
  video is read as soon as the button shows on it, without your cookies.
- YouTube: a download starts right after you pick a quality. The video isn't read a second time.

## 0.4.1

### What's new

- 20 languages, among them বাংলা, العربية, Español, Français, Deutsch, 日本語 and 中文: Settings >
  Appearance. The app starts in the language of your computer.
- A new, brighter logo.
- Your own look: accent colours, a theme that turns dark by the clock, the size of the interface,
  and the columns of the list.
- A mini window with the running downloads, and a drop zone for links; both stay on top.
- A password for the app, keyboard shortcuts you can change, and a help page.
- TM Download Manager for Linux: `.deb` and `.rpm` packages.
- A progress window opens when a download starts: percent, speed, time left, and every connection
  under "Show details". Settings > General turns it off.
- The browser extension comes with the app, with nothing else to download. After installing, the
  app shows how to add it to your browsers.
- New settings: which sounds play, clearing completed downloads from the list, starting known file
  types without asking, the speeds in the status bar, and hiding the tray icon.

### Fixed

- The sounds for a completed, failed or added download never played.
- Your own sound file was only used for queues.
- The small windows cut off text or left empty space: each is now as tall as its content.
- With a large interface size, some buttons were out of reach.
- Sizes and speeds were written backwards in Arabic and Persian.

## 0.3.0

### What's new

- FTP and FTPS downloads go through your HTTP or SOCKS5 proxy (the system proxy isn't used for FTP).
- FTPS servers that encrypt from the start (port 990) work, and are found without typing the port.
- FTP over IPv6.
- Archives: extract ZIP, RAR, 7z and TAR files by themselves or from the menu, with a list of
  passwords to try and an option to delete the archive afterwards. "What's inside" shows the files
  first. Archives are known by their content, whatever their name is.
- Look inside a ZIP before downloading it, and download only the files you want.
- "Convert and pack": change pictures, music and videos to another format, make a file smaller
  than a size you choose, or pack files into a ZIP.
- Open finished files of the types you choose. Programs and scripts never open by themselves.
- Antivirus: scan finished files with Windows Defender, ClamAV or your own program, and choose what
  happens to a file with a threat or one that couldn't be scanned.
- The clipboard monitor notices `ftps://` links.
- The browser extension comes with each release: `tmdm-chromium.zip` (Chrome, Edge, Brave) and
  `tmdm-firefox.zip`. Unpack it, open the browser's extensions page, turn on Developer mode,
  choose Load unpacked and pick the folder.

### Fixed

- FTP servers that can't resume a file, or don't tell its size, no longer make the download fail.
- An FTP server that stops answering no longer holds a download forever.
- An FTP file cut short by the server is fetched again instead of being taken as complete.
- Exported settings no longer contain passwords. Importing settings keeps the ones on this computer.
- A user name and password inside an address are stored encrypted and no longer shown with it.

## 0.2.0

### What's new

- A new icon: "TM" on a teal tile, for the app, tray, installers and browser extension.
- Queues: your own queues, each with its number of downloads at once and speed limit. Move downloads between queues and up and down inside one.
- Schedules: start a queue once, every day or on chosen days, stop it at a set time, and wake the computer to start.
- When a queue finishes: play a sound, exit, lock, sleep, hibernate, shut down or run a command, after a 30-second countdown you can cancel.
- Batch download from a pasted list or a pattern such as `file[001-100].zip`.
- Site grabber: finds files on a website by depth, pages to visit and file type, with a login, robots.txt and saved projects.
- Statistics: today, 7 days, 30 days and all time, top sites, categories, the live speed and what was received each day.
- A link checker, folder rules by site, and a clipboard monitor setting.
- Import lists from other download managers (address lists, IDM `.ef2`, aria2, CSV, web pages) and export yours as CSV or JSON.

### Fixed

- Downloads added at the same moment keep their order in the list.
- A download that has just started no longer shows "Retrying" for a moment.

## 0.1.0

### What's new

- Downloads over HTTP and HTTPS with up to 32 connections per file. Pause and resume, also after the app or the computer restarts.
- Speed limits, categories and checksum verification.
- A browser extension for Chrome, Edge, Brave and Firefox (not in the browser stores yet) that takes over downloads and adds "Download video" to video players.
- Videos from YouTube and other sites, HLS and DASH streams, playlists, subtitles, audio only, and downloading part of a video.
- Updates from inside the app, checked against a signature.
