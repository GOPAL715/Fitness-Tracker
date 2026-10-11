<#
  Health-integration and notification lifecycle verification against the running stack.

  The purpose of this script is to separate three things that are easy to conflate:
    * behaviour this deployment really has (validation, ownership isolation, failure categorisation),
    * behaviour that only exists behind external credentials (a live provider sync), and
    * behaviour proved only by mocked unit tests.

  Every check is live, against real PostgreSQL/Redis. Where a provider connector is not
  configured, the check asserts the documented failure rather than pretending the provider
  was reached.

  Usage:
    powershell -File scripts/qa-health-notifications.ps1
#>
param([string]$BaseUrl = "http://localhost:8080/api/v1")

$ErrorActionPreference = "Continue"
$script:Pass = 0
$script:Fail = 0

function Invoke-Api {
  param([string]$Method, [string]$Path, [object]$Body = $null, [string]$Token = $null)
  $headers = @{}
  if ($Token) { $headers["Authorization"] = "Bearer $Token" }
  $params = @{ Uri = ($BaseUrl + $Path); Method = $Method; Headers = $headers; UseBasicParsing = $true; TimeoutSec = 45 }
  if ($null -ne $Body) {
    $params["Body"] = (ConvertTo-Json $Body -Depth 10)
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

function Check([string]$Name, [hashtable]$Result, [int[]]$Expected, [string]$Assert = "") {
  $statusOk = $Expected -contains [int]$Result.status
  $detail = "status=$($Result.status) expected=$($Expected -join '|')"
  $assertOk = $true
  if ($Assert -and $statusOk) {
    $body = $Assert
    if ($body -match '^\s*param\s*\(') { $body = ($body -replace '^\s*param\s*\([^)]*\)\s*', '') }
    $body = $body.Trim()
    if ($body.StartsWith('{') -and $body.EndsWith('}')) { $body = $body.Substring(1, $body.Length - 2) }
    $body = ($body -replace '^return\s+', '').Trim()
    try {
      $val = & ([scriptblock]::Create("param(`$r) $body")) $Result
      if ($val -is [System.Management.Automation.ScriptBlock]) { $val = & $val $Result }
      $assertOk = [bool]$val
    } catch { $assertOk = $false; $detail += " ASSERT_ERROR" }
    if (-not $assertOk) { $detail += " ASSERT_FAILED" }
  }
  $ok = $statusOk -and $assertOk
  if ($ok) { $script:Pass++ } else { $script:Fail++ }
  Write-Output ("{0,-5} {1} [{2}]" -f $(if ($ok) { "PASS" } else { "FAIL" }), $Name, $detail)
}

$stamp = [guid]::NewGuid().ToString("N").Substring(0, 8)
$reg = Invoke-Api POST "/auth/register" @{ email = "health-e2e-$stamp@example.test"; password = "StrongPass123!" }
Check "register throwaway account" $reg 200 'param($r) { $r.text -match "access_token" }'
$tok = ((Json $reg.text)).access_token
$other = Invoke-Api POST "/auth/register" @{ email = "health-e2e-b-$stamp@example.test"; password = "StrongPass123!" }
Check "register second throwaway account" $other 200 'param($r) { $r.text -match "access_token" }'
$tok2 = ((Json $other.text)).access_token
if (-not $tok -or -not $tok2) { Write-Output "FATAL account setup failed (tok present=$([bool]$tok) tok2 present=$([bool]$tok2))"; exit 2 }

# ======================================================== HEALTH: catalogue
$cat = Invoke-Api GET "/health/integrations" $null $tok
Check "integration catalogue is served" $cat 200 'param($r) { @(Json $r.text).integrations.Count -ge 4 }'
Check "no credential-shaped fields leak into the catalogue" $cat 200 'param($r) { $t = [string]$r.text; ($t -notmatch "access_token") -and ($t -notmatch "client_secret") }'

# ======================================================== HEALTH: connect + isolate
$dev = Invoke-Api POST "/health/devices" @{ provider = "health-connect"; device_name = "QA Phone"; device_type = "phone" } $tok
Check "connect a provider" $dev 200 'param($r) { (Json $r.text).id -ne $null }'
$devId = (Json $dev.text).id

$badProvider = Invoke-Api POST "/health/devices" @{ provider = "not-a-real-provider"; device_name = "X" } $tok
Check "unknown provider is rejected" $badProvider 400

$crossSync = Invoke-Api POST "/health/devices/$devId/sync" @{} $tok2
Check "another account cannot sync this device (404)" $crossSync 404
$crossList = Invoke-Api GET "/health/devices" $null $tok2
Check "another account cannot list this device" $crossList 200, 404 'param($r) { [string]$r.text -notmatch [string]$devId }'

# ======================================================== HEALTH: sync outcome
# NO EXTERNAL CONNECTIVITY. This deployment ships no server-side provider connector, so
# HealthSyncService throws IllegalStateException("no connector configured") and the global handler
# maps it to a categorised 502 rather than a bare 500. A real connector failure throws
# HealthProviderException, which maps to health_provider_<category>; that path is covered by the
# backend's own integration tests, not by this live script.
# HealthSyncService has no server-side connector in this deployment, so sync() returns
# SyncResult(errorCategory=unavailable) and the controller throws HealthProviderException, which
# the global handler maps to a categorised 502 (never a bare 500). Code is health_provider_<category>.
$sync = Invoke-Api POST "/health/devices/$devId/sync" @{} $tok
Check "sync without a connector is a categorised 502, never a 500" $sync 502 'param($r) { $j = Json $r.text; ($j.code -eq "health_provider_unavailable") -and ($j.message -ne $null) }'
Check "the 502 does not echo provider internals" $sync 502 'param($r) { $t = [string]$r.text; ($t -notmatch "Exception") -and ($t -notmatch "java.lang") -and ($t -notmatch "at com.fittrack") }'

$after = Invoke-Api GET "/health/integrations" $null $tok
Check "the failed sync is reflected as sync_failed" $after 200 'param($r) { $hc = @(Json $r.text).integrations | Where-Object { $_.provider -eq "health-connect" }; $hc.connection_state -eq "sync_failed" }'

$disc = Invoke-Api DELETE "/health/devices/$devId" $null $tok
Check "disconnect reports retained history" $disc 200 'param($r) { $j = Json $r.text; ($j.disconnected -eq $true) -and ($j.imported_history_retained -eq $true) }'
$afterDisc = Invoke-Api GET "/health/integrations" $null $tok
Check "provider reads disconnected afterwards" $afterDisc 200 'param($r) { $hc = @(Json $r.text).integrations | Where-Object { $_.provider -eq "health-connect" }; $hc.connection_state -eq "disconnected" }'

# ======================================================== NOTIFICATIONS: preferences
$prefs = Invoke-Api GET "/notification-preferences" $null $tok
Check "notification preferences load" $prefs 200
$prefsPut = Invoke-Api PUT "/notification-preferences" @{
  pushEnabled = $true; reminderNotificationsEnabled = $true; quietHoursEnabled = $true
  quietHoursStart = "22:00"; quietHoursEnd = "07:00"; timezone = "Asia/Kolkata"
} $tok
Check "save notification preferences" $prefsPut 200
$prefsBack = Invoke-Api GET "/notification-preferences" $null $tok
Check "saved preferences persist" $prefsBack 200 'param($r) { (Json $r.text).quietHoursEnabled -eq $true }'

# A quiet-hours window is only meaningful complete, so the server must refuse half of one.
$badQuiet = Invoke-Api PUT "/notification-preferences" @{
  quietHoursEnabled = $true; quietHoursStart = "22:00"; quietHoursEnd = $null; timezone = $null
} $tok
Check "half-specified quiet hours are refused" $badQuiet 400, 409, 422

# ======================================================== NOTIFICATIONS: reminder lifecycle
$rem = Invoke-Api POST "/reminders" @{
  type = "hydration"; title = "QA water"; message = "Hydrate"; scheduled_time = "10:00:00"
  days_of_week = "1,2,3,4,5"; enabled = $true; timezone = "Asia/Kolkata"; recurrence = "daily"
} $tok
Check "create reminder" $rem 200 'param($r) { (Json $r.text).id -ne $null }'
$remId = (Json $rem.text).id

Check "reminder schedule is served" (Invoke-Api GET "/reminders/schedule" $null $tok) 200
# `attempts` is an array that is legitimately empty until the delivery worker has run at least one
# pass, so the contract is "the key exists and is a collection", not "it is non-empty". Comparing
# with -ne $null would fail on an empty array.
Check "delivery history exposes an attempts collection" (Invoke-Api GET "/reminders/$remId/delivery-history" $null $tok) 200 'param($r) { $j = Json $r.text; ($null -ne $j) -and ($null -ne $j.attempts) }'
Check "reschedule returns a next occurrence" (Invoke-Api POST "/reminders/$remId/reschedule" @{} $tok) 200 'param($r) { (Json $r.text).next_occurrence_at -ne $null }'
Check "another account cannot read this reminder (404)" (Invoke-Api GET "/reminders/$remId" $null $tok2) 404
Check "malformed scheduled_time is a clean 400" (Invoke-Api POST "/reminders" @{ title = "Bad"; scheduled_time = "not-a-time"; enabled = $true } $tok) 400
Check "reminder can be disabled" (Invoke-Api PUT "/reminders/$remId" @{ enabled = $false } $tok) 200

# ======================================================== PUSH: config-gated
$pushCfg = Invoke-Api GET "/push/config" $null $tok
Check "push config is served" $pushCfg 200 'param($r) { (Json $r.text).enabled -ne $null }'
Write-Output ("INFO  push delivery configured in this deployment: " + (Json $pushCfg.text).enabled)

$sub = Invoke-Api POST "/push/subscriptions" @{
  endpoint = "https://fcm.googleapis.com/fcm/send/health-e2e-$stamp"
  p256dh = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4_QEE"
  auth = "AQIDBAUGBwgJCgsMDQ4PEA"
} $tok
Check "register a push subscription" $sub 200 'param($r) { (Json $r.text).id -ne $null }'
Check "subscription response omits p256dh/auth_secret" $sub 200 'param($r) { $t = [string]$r.text; ($t -notmatch "p256dh") -and ($t -notmatch "auth_secret") }'

Write-Output ""
Write-Output "HEALTH/NOTIFICATION TOTAL: $($script:Pass) passed, $($script:Fail) failed, $($script:Pass + $script:Fail) checks"
if ($script:Fail -gt 0) { exit 1 }

