# Prepares a release: checks that CHANGELOG.md has notes for the version, writes the version
# everywhere it is kept, commits and tags. Pushing the tag (the command is printed at the end)
# makes GitHub build the installers and publish the release.
#   pwsh scripts/release.ps1 0.2.0
param([Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Invoke-Checked([string]$What, [scriptblock]$Body) {
    & $Body
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit $LASTEXITCODE)" }
}

# Changes only the version line, so the file keeps its layout.
function Set-Version([string]$File, [string]$Pattern) {
    $text = Get-Content $File -Raw
    $new = [regex]::new($Pattern, 'Multiline').Replace($text, "`${1}$Version`${2}", 1)
    if ($new -eq $text) { throw "No version to change in $File" }
    Set-Content $File $new -NoNewline
}

if ((git rev-parse --abbrev-ref HEAD) -ne 'main') { throw 'Release from the main branch' }
if (git status --porcelain) { throw 'Commit or set aside your changes first' }
if (git tag -l "v$Version") { throw "v$Version exists already" }
./scripts/release-notes.ps1 -Version $Version | Out-Null

$config = 'app/src-tauri/tauri.conf.json'
$current = (Get-Content $config -Raw | ConvertFrom-Json).version
if ([version]$Version -lt [version]$current) { throw "$Version is older than $current" }

if ($Version -ne $current) {
    Set-Version $config '^(  "version": ")[^"]+(")'
    Set-Version 'Cargo.toml' '^(version = ")[^"]+(")'
    foreach ($dir in 'app', 'extension') {
        Invoke-Checked "npm version in $dir" { npm version $Version --no-git-tag-version --prefix $dir | Out-Null }
    }
    Invoke-Checked 'cargo update' { cargo update --workspace --offline }
    Invoke-Checked 'git commit' { git commit -am "Release $Version" }
}

Invoke-Checked 'git tag' { git tag -a "v$Version" -m "TM Download Manager $Version" }
"Tagged v$Version. To build the release: git push origin main v$Version"
