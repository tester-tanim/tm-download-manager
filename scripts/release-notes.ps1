# Prints the CHANGELOG.md section of one version: the release notes. Fails when there is none.
param([Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'

$lines = @(Get-Content (Join-Path (Split-Path -Parent $PSScriptRoot) 'CHANGELOG.md') -Encoding utf8)
$start = $null
for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^## $([regex]::Escape($Version))(\s|$)") { $start = $i; break }
}
if ($null -eq $start) { throw "CHANGELOG.md has no '## $Version' section" }

$body = for ($i = $start + 1; $i -lt $lines.Count -and $lines[$i] -notmatch '^## '; $i++) { $lines[$i] }
$text = (@($body) -join "`n").Trim()
if (-not $text) { throw "The '## $Version' section of CHANGELOG.md is empty" }
$text
