# Runs the CI steps locally. Stops at the first failure.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Invoke-Step([string]$Name, [scriptblock]$Body) {
    Write-Host "== $Name" -ForegroundColor Cyan
    & $Body
    if ($LASTEXITCODE -ne 0) { throw "$Name failed (exit $LASTEXITCODE)" }
}

Invoke-Step 'UI dependencies' { npm ci --prefix app --no-fund }
Invoke-Step 'UI typecheck' { npm run typecheck --prefix app }
Invoke-Step 'UI tests' { npm test --prefix app }
Invoke-Step 'UI build' { npm run build --prefix app }
Invoke-Step 'Extension dependencies' { npm ci --prefix extension --no-fund }
Invoke-Step 'Extension typecheck' { npm run typecheck --prefix extension }
Invoke-Step 'Extension tests' { npm test --prefix extension }
Invoke-Step 'Extension build' { npm run build --prefix extension }
Invoke-Step 'Format' { cargo fmt --all --check }
Invoke-Step 'Clippy' { cargo clippy --workspace --all-targets -- -D warnings }
Invoke-Step 'Rust tests' { cargo test --workspace }
Invoke-Step 'npm audit' { npm audit --prefix app --audit-level=high }
Invoke-Step 'npm audit (extension)' { npm audit --prefix extension --audit-level=high }
