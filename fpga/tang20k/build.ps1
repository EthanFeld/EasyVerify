param([ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Tag = (Get-Date -Format 'yyyyMMdd-HHmmss'))
$ErrorActionPreference = 'Stop'
$gowin = if ($env:GOWIN_HOME) { $env:GOWIN_HOME } else { 'C:\Gowin\Gowin_V1.9.11.03_Education_x64' }
$sh = Join-Path $gowin 'IDE\bin\gw_sh.exe'
if (!(Test-Path -LiteralPath $sh)) { throw "Missing Gowin compiler at $sh" }

# sim.js stages the exact tested sources and refuses to overwrite a previous run.
& node (Join-Path $PSScriptRoot 'sim.js') $Tag
if ($LASTEXITCODE -ne 0) { throw 'Tang Nano 20K simulation failed' }
Push-Location -LiteralPath (Join-Path $PSScriptRoot "..\..\out\tang20k\$Tag")
try {
    $sources = Get-ChildItem -File | Where-Object Name -NotIn 'verify.v','verify.vvp'
    $sources | Get-FileHash -Algorithm SHA256 | Select-Object Path,Hash | Export-Csv -Path inputs.csv
    & $sh (Resolve-Path 'build.tcl').Path *> console.txt
    $status = $LASTEXITCODE
    Get-Content console.txt -Tail 16
    $image = 'impl\pnr\easyverify.fs'
    if ($status -ne 0 -or !(Test-Path -LiteralPath $image)) { throw "Gowin failed (exit $status)" }
    $report = Get-Content -LiteralPath 'impl\pnr\easyverify.rpt.txt' -Raw
    if ($report -notmatch 'GW2AR-LV18QN88C8/I7' -or $report -notmatch '<Device Version>: C' -or
        $report -notmatch '--pROM\s*\| 1\b') { throw 'Unexpected part or missing loader ROM' }
    $timing = (Get-Content -LiteralPath 'impl\pnr\easyverify_tr_content.html' -Raw) -replace '<[^>]*>',' ' -replace '\s+',' '
    if ($timing -notmatch 'Numbers of Setup Violated Endpoints 0 Numbers of Hold Violated Endpoints 0 ' -or
        $timing -notmatch 'clk60 60\.000\(MHz\) ([\d.]+)\(MHz\)' -or [double]$Matches[1] -lt 60) {
        throw 'Check the 60 MHz timing report'
    }
    Write-Output "60 MHz passed. Reported Fmax $($Matches[1]) MHz."
    Get-FileHash -LiteralPath $image -Algorithm SHA256 | Format-List
} finally {
    Pop-Location
}
