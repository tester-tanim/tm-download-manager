# Builds the native messaging host that the installers ship next to the app and puts it where
# app/src-tauri/tauri.release.conf.json expects it. Run it before:
#   npx tauri build --config src-tauri/tauri.release.conf.json     (in app/, with TAURI_SIGNING_PRIVATE_KEY set)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$manifest = Join-Path $root "Cargo.toml"

cargo build --release --manifest-path $manifest -p tm-native-host
if ($LASTEXITCODE) { throw "cargo build failed" }

$target = (cargo metadata --format-version 1 --no-deps --manifest-path $manifest | ConvertFrom-Json).target_directory
$binaries = Join-Path $root "app/src-tauri/binaries"
New-Item -ItemType Directory -Force $binaries | Out-Null
Copy-Item (Join-Path $target "release/tmdm-native-host.exe") (Join-Path $binaries "tmdm-native-host-x86_64-pc-windows-msvc.exe") -Force
