#!/bin/sh
# Linux: builds the native messaging host that the packages ship next to the app and puts it where
# app/src-tauri/tauri.release.conf.json expects it. Build the extension first (extension/: npm run
# build), then run this, then in app/:
#   npx tauri build --config src-tauri/tauri.release.conf.json
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
cargo build --release -p tm-native-host
target=${CARGO_TARGET_DIR:-$root/target}
triple=$(rustc -vV | sed -n 's/^host: //p')
mkdir -p app/src-tauri/binaries
cp "$target/release/tmdm-native-host" "app/src-tauri/binaries/tmdm-native-host-$triple"
