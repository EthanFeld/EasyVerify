param([ValidatePattern('^[A-Za-z0-9_-]+$')][string]$Tag = (Get-Date -Format 'yyyyMMdd-HHmmss'))
$ErrorActionPreference = 'Stop'
$gowin = if ($env:GOWIN_HOME) { $env:GOWIN_HOME } else { 'C:\Gowin\Gowin_V1.9.11.03_Education_x64' }
$sh = Join-Path $gowin 'IDE\bin\gw_sh.exe'
if (!(Test-Path -LiteralPath $sh)) { throw "Missing Gowin compiler at $sh" }
& node (Join-Path $PSScriptRoot 'sim.js') $Tag
if ($LASTEXITCODE -ne 0) { throw 'External pad simulation failed' }
Push-Location -LiteralPath (Join-Path $PSScriptRoot "..\..\..\..\out\tang-usb-ext\$Tag")
try {
    & $sh (Resolve-Path 'build.tcl').Path *> console.txt
    $status=$LASTEXITCODE
    Get-Content console.txt -Tail 14
    $image='impl\pnr\external.fs'
    if ($status -ne 0 -or !(Test-Path -LiteralPath $image)) { throw "Gowin failed (exit $status)" }
    $report=Get-Content -LiteralPath 'impl\pnr\external.rpt.txt' -Raw
    if ($report -notmatch 'GW2AR-LV18QN88C8/I7' -or $report -notmatch '<Device Version>: C') {throw 'Unexpected device'}
    $pins = @{dp=29; dm=30; dm_pull=31; key1=88}
    foreach ($key in $pins.Keys) {
        $pin=$pins[$key]
        if ($report -notmatch "(?m)^\s*$key\s+\|[^|]+\|\s*$pin/\d[^\r\n]+LVCMOS33[^\r\n]+NONE") {
            throw "Check pin placement for $key on $pin"
        }
    }
    $timing=(Get-Content -LiteralPath 'impl\pnr\external_tr_content.html' -Raw) -replace '<[^>]*>',' ' -replace '\s+',' '
    if ($timing -notmatch 'Numbers of Setup Violated Endpoints 0 Numbers of Hold Violated Endpoints 0 ' -or
        $timing -notmatch 'clk60 60\.000\(MHz\) ([\d.]+)\(MHz\)' -or [double]$Matches[1] -lt 60) {
        throw 'Check timing report'
    }
    Write-Output "60 MHz passed. Reported Fmax $($Matches[1]) MHz."
    Get-FileHash -LiteralPath $image -Algorithm SHA256 | Format-List
} finally {
    Pop-Location
}
