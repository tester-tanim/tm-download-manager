# Runs the CI steps locally. Stops at the first failure.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Invoke-Step([string]$Name, [scriptblock]$Body) {
    Write-Host "== $Name" -ForegroundColor Cyan
    if (-not $env:GITHUB_ACTIONS) { & $Body }
    else {
        & $Body 2>&1 | ForEach-Object { "$_" } | Tee-Object -Variable log
        if ($LASTEXITCODE -ne 0) {
            # On the run's page too: the log itself can only be read after signing in.
            $plain = $log -replace '\x1b\[[0-9;]*m'
            $why = @($plain | Select-String 'panicked at|FAILED|^error|^\s*(FAIL|×)|assertion' -Context 0, 3 |
                ForEach-Object { $_.Line; $_.Context.PostContext }) + @($plain | Select-Object -Last 8)
            $text = ($why | Select-Object -First 50) -join "`n"
            "::error title=$Name failed::" + $text.Replace('%', '%25').Replace("`r", '').Replace("`n", '%0A')
        }
    }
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
