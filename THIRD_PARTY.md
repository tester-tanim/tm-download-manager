# Third-party code

## Prism Download Manager

`crates/engine`, `crates/testserver`, `crates/core`, `crates/native-host` and `extension` contain
code adapted from Prism Download Manager (https://github.com/FortoGraphy/prism-download-manager),
commit 849ec12. It was renamed and changed: out-of-scope features were removed and missing
requirements added. Its name, logo, artwork, sounds, extension ID and website are not used.

Its licence:

```
MIT License

Copyright (c) 2026 Jan Sechovec and Prism contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## unrar

`vendor/unrar` is the `unrar` crate 0.5.8 (https://github.com/muja/unrar.rs, MIT OR Apache-2.0,
texts in that folder) with one fix for a read past the end of a buffer.

## Programs the app downloads

These aren't part of the app or its installers. The app fetches them from their own projects when
they are needed for videos or converting, checks each file's SHA-256 checksum, and runs them as
separate programs under their own licences.

| Program | Used for | Licence |
|---|---|---|
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Reading and downloading videos | Unlicense; its ready-made programs include parts under other licences, GPLv3 among them |
| [FFmpeg](https://ffmpeg.org), built by [BtbN](https://github.com/BtbN/FFmpeg-Builds) | Joining and converting video and sound | GPL |
| [Deno](https://github.com/denoland/deno) | Running the scripts yt-dlp needs for some sites | MIT |

## Fonts

The website, and the pictures in `docs/img`, use these fonts under the SIL Open Font License 1.1.
Their licence texts are in `site/fonts`.

- [Baloo Da 2](https://github.com/EkType/Baloo2), Copyright 2019 The Baloo 2 Project Authors
- Hind Siliguri, Copyright (c) 2015 Indian Type Foundry

## Libraries

Rust and npm dependencies keep their own licences (see `Cargo.lock` and the `package-lock.json`
files). The `unrar` crate contains RARLAB's UnRAR source under the UnRAR licence: it may be used
to extract RAR archives, not to create them or to reproduce the RAR compression algorithm.
