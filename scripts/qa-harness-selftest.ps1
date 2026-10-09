# Proves the Check() harness in qa-api-smoke.ps1 can actually report a FAIL.
# If assertions were being swallowed, the second probe would report PASS.
$ErrorActionPreference = "Stop"
# $PSScriptRoot is the script's own directory (...\scripts). An earlier revision assumed it could be
# empty and fell back to the CWD, which produced ...\scripts\scripts. Resolve defensively instead:
# walk up until a directory containing both scripts/ and backend/ is found.
$here = $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($here)) { $here = (Get-Location).Path }
$root = $here
for ($i = 0; $i -lt 4 -and -not (Test-Path (Join-Path $root 'backend')); $i++) {
  $root = Split-Path -Parent $root
}
$harness = Join-Path $root 'scripts/qa-api-smoke.ps1'
if (-not (Test-Path $harness)) {
  Write-Host "SELFTEST: harness not found (looked at $harness)"
  exit 1
}

# Extract the helper functions only (everything before the "authentication" section).
$src = Get-Content $harness -Raw
$cut = $src.IndexOf('# ---------------------------------------------------------------- authentication')
if ($cut -lt 0) { Write-Host 'SELFTEST: could not locate the helper/body boundary'; exit 1 }
$helpers = $src.Substring(0, $cut)
Write-Host "SELFTEST: harness helpers loaded from $harness"

$probe = @"
$helpers

`$fakeOk  = @{ status = 200; text = '{"profile":{"display_name":"Real"}}' }
`$fakeBad = @{ status = 200; text = '{"profile":{"display_name":"Other"}}' }

`$trueBody  = 'param(`$r) { return (Json `$r.text).profile.display_name -eq "Real" }'
`$falseBody = 'param(`$r) { return (Json `$r.text).profile.display_name -eq "Missing" }'

Check 'SELFTEST-true-assertion-passes'  `$fakeOk  200 `$trueBody
Check 'SELFTEST-false-assertion-fails'  `$fakeBad 200 `$falseBody
Check 'SELFTEST-wrong-status-fails'     `$fakeBad 201

Write-Host ''
Write-Host "HARNESS_SELFTEST pass=`$(`$script:Pass) fail=`$(`$script:Fail)"
if (`$script:Fail -ne 2) { Write-Host 'HARNESS_SELFTEST_RESULT=UNRELIABLE'; exit 1 }
Write-Host 'HARNESS_SELFTEST_RESULT=OK'
"@

$tmp = Join-Path $env:TEMP 'qa-harness-selftest.ps1'
Set-Content -Path $tmp -Value $probe -Encoding UTF8
# Leave a copy next to the repo for inspection when the self-test fails; the generated file is
# where a quoting bug actually shows up, and it is otherwise deleted before anyone can read it.
Copy-Item $tmp (Join-Path $root 'harness-selftest-generated.ps1') -Force
powershell -NoProfile -ExecutionPolicy Bypass -File $tmp
$code = $LASTEXITCODE
Write-Host "SELFTEST: generated probe at $(Join-Path $root 'harness-selftest-generated.ps1')"
Remove-Item $tmp -Force
exit $code
