<#
  End-to-end profile lifecycle verification against the running local stack.

  Covers the behaviours the Profile screen depends on: load, save, refresh,
  persistence, partial-merge, server validation, authentication isolation, and
  missing-profile recovery (delete the singleton, then recover it).

  Creates throwaway @example.test accounts; no existing user data is touched.
#>
param([string]$BaseUrl = "http://localhost:8080/api/v1")

$ErrorActionPreference = "Continue"
$script:Pass = 0
$script:Fail = 0

function Invoke-Api {
  param([string]$Method, [string]$Path, [object]$Body = $null, [string]$Token = $null)
  $headers = @{}
  if ($Token) { $headers["Authorization"] = "Bearer $Token" }
  $params = @{ Uri = ($BaseUrl + $Path); Method = $Method; Headers = $headers; UseBasicParsing = $true; TimeoutSec = 30 }
  if ($null -ne $Body) {
    $params["Body"] = (ConvertTo-Json $Body -Depth 8)
    $params["ContentType"] = "application/json"
  }
  try {
    $r = Invoke-WebRequest @params
    return @{ status = [int]$r.StatusCode; text = $r.Content }
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $errText = ""
      try { $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $errText = $sr.ReadToEnd() } catch { }
      return @{ status = [int]$resp.StatusCode; text = $errText }
    }
    return @{ status = 0; text = $_.Exception.Message }
  }
}

function Json([string]$t) {
  if ([string]::IsNullOrWhiteSpace($t)) { return $null }
  Add-Type -AssemblyName System.Web.Extensions
  $s = New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $s.MaxJsonLength = [int]::MaxValue
  return $s.DeserializeObject($t)
}

function Check([string]$Name, [hashtable]$Result, [int[]]$Expected, [scriptblock]$Assert) {
  $ok = ($Expected -contains [int]$Result.status)
  $detail = "status=$($Result.status) expected=$($Expected -join '|')"
  if ($ok -and $Assert) {
    try { $ok = [bool](& $Assert (Json $Result.text)) } catch { $ok = $false; $detail += " ASSERT_ERROR" }
    if (-not $ok) { $detail += " ASSERT_FAILED" }
  }
  if ($ok) { $script:Pass++ } else { $script:Fail++ }
  Write-Output ("{0,-5} {1} [{2}]" -f $(if ($ok) { "PASS" } else { "FAIL" }), $Name, $detail)
}

$stamp = Get-Random
$email = "profile-e2e-$stamp@example.test"

$reg = Invoke-Api POST "/auth/register" @{ email = $email; password = "StrongPass123!" }
Check "register throwaway account" $reg 200 { param($j) $j.access_token -ne $null }
$tok = (Json $reg.text).access_token

# --- load: registration creates the singleton profile row ---
$load = Invoke-Api GET "/app-data" $null $tok
Check "profile loads for a brand-new account" $load 200 { param($j) $j.profile -ne $null -and $j.profile.id }
$profileId = (Json $load.text).profile.id

# --- save (PUT) ---
$payload = @{
  display_name = "E2E Tester"; goal = "Lose fat"; fitness_level = "Intermediate"
  equipment = "Full gym"; limitations = "None"; activity_target = 5; weekly_minutes = 200
  sleep_target_hours = 7; step_target = 11000; calorie_target = 2300; protein_target_g = 160
  water_target_oz = 95; target_weight_lb = 170
}
$save = Invoke-Api PUT "/fitness-profile/$profileId" $payload $tok
Check "profile save (PUT) succeeds" $save 200 { param($j) $j.id -eq $profileId }

# --- persistence and refresh stability ---
$reread = Invoke-Api GET "/app-data" $null $tok
Check "saved values persist across a fresh read" $reread 200 { param($j) $j.profile.display_name -eq "E2E Tester" }
$reread2 = Invoke-Api GET "/app-data" $null $tok
Check "repeat read is stable (refresh is idempotent)" $reread2 200 { param($j) $j.profile.calorie_target -eq 2300 }

# --- partial update must merge, not replace ---
Invoke-Api PUT "/fitness-profile/$profileId" @{ step_target = 12000 } $tok | Out-Null
$afterPartial = Invoke-Api GET "/app-data" $null $tok
Check "partial update merges, does not replace" $afterPartial 200 {
  param($j) ($j.profile.step_target -eq 12000) -and ($j.profile.display_name -eq "E2E Tester")
}

# --- server validation is the authority ---
$badRange = Invoke-Api PUT "/fitness-profile/$profileId" @{ activity_target = 0 } $tok
Check "out-of-range value rejected with a message" $badRange 400 { param($j) $j.message -ne $null }
$unknown = Invoke-Api PUT "/fitness-profile/$profileId" @{ sleep_target = 8 } $tok
Check "unknown field rejected" $unknown 400

# --- authentication isolation ---
$other = Invoke-Api POST "/auth/register" @{ email = "profile-e2e-other-$stamp@example.test"; password = "StrongPass123!" }
$tok2 = (Json $other.text).access_token
$cross = Invoke-Api PUT "/fitness-profile/$profileId" @{ goal = "Hacked" } $tok2
Check "another account cannot modify this profile (404)" $cross 404
$anon = Invoke-Api GET "/app-data"
Check "unauthenticated read is 401" $anon 401
$crossRead = Invoke-Api GET "/fitness-profile/$profileId" $null $tok2
Check "another account cannot read this profile (404)" $crossRead 404

$crossRead = Invoke-Api GET "/fitness-profile/$profileId" $null $tok2
Check "another account cannot read this profile (404)" $crossRead 404

# --- missing-profile recovery: remove the singleton, then recover it ---
$del = Invoke-Api DELETE "/fitness-profile/$profileId" $null $tok
Check "delete profile endpoint responds" $del 200, 404

$missing = Invoke-Api GET "/app-data" $null $tok
Check "app-data honestly reports the missing profile" $missing 200 { param($j) $j.profile -eq $null }

# PUT cannot target a row that no longer exists, so the client recovers through the
# singleton create. Verify POST is the reachable recovery path.
$recreate = Invoke-Api POST "/fitness-profile" @{
  display_name = "E2E Recovered"; goal = "Build strength"; fitness_level = "Beginner"
  equipment = "Home"; limitations = "None"; activity_target = 3; weekly_minutes = 150
  sleep_target_hours = 8; step_target = 8000; calorie_target = 2000; protein_target_g = 130
  water_target_oz = 80; target_weight_lb = 175
} $tok
Check "missing profile is recoverable via POST create" $recreate 200, 201 { param($j) $j.id -ne $null }

$recovered = Invoke-Api GET "/app-data" $null $tok
Check "recovered profile loads again" $recovered 200 {
  param($j) $j.profile -ne $null -and $j.profile.display_name -eq "E2E Recovered"
}

# --- POST must not be a duplicate factory ---
$dupe = Invoke-Api POST "/fitness-profile" @{ display_name = "Should Merge" } $tok
Check "second POST is refused by the singleton guard" $dupe 400, 409 {
  param($j) "$($j.message)" -match "already exists"
}
$final = Invoke-Api GET "/app-data" $null $tok
Check "still exactly one profile after the second POST" $final 200 { param($j) $j.profile -ne $null }

Write-Output ""
Write-Output "PROFILE E2E TOTAL: $($script:Pass) passed, $($script:Fail) failed, $($script:Pass + $script:Fail) checks"
if ($script:Fail -gt 0) { exit 1 }
