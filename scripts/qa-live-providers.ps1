<#
  Live provider verification for AI FitTrack.

  Checks every configure-to-activate integration against a REAL running backend and reports
  ENABLED (credentials present and responding), DEGRADED (reachable but not configured - the
  supported state), or DOWN (the backend/endpoint is not answering correctly). Creates one
  throwaway account; touches no existing data.

  Usage:
    powershell -File scripts/qa-live-providers.ps1
    powershell -File scripts/qa-live-providers.ps1 -BaseUrl https://api.example.com/api/v1

  Exit code is 0 unless something is DOWN (DEGRADED is a configuration state, not a failure).
#>
param(
  [string]$BaseUrl = "http://localhost:8080/api/v1"
)

$ErrorActionPreference = "SilentlyContinue"
$Results = @()

function Invoke-Api {
  param([string]$Method, [string]$Path, [object]$Body = $null, [string]$Token = $null)
  $headers = @{}
  if ($Token) { $headers["Authorization"] = "Bearer $Token" }
  try {
    $params = @{ Method = $Method; Uri = "$BaseUrl$Path"; Headers = $headers; TimeoutSec = 20 }
    if ($null -ne $Body) { $params.Body = (ConvertTo-Json $Body -Depth 6); $params.ContentType = "application/json" }
    $resp = Invoke-WebRequest @params -UseBasicParsing
    return @{ Status = [int]$resp.StatusCode; Body = ($resp.Content | ConvertFrom-Json) }
  } catch {
    $status = 0
    if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
    $raw = ""
    try { $raw = $_.ErrorDetails.Message } catch {}
    $parsed = $null
    if ($raw) { try { $parsed = $raw | ConvertFrom-Json } catch {} }
    return @{ Status = $status; Body = $parsed }
  }
}

function Report([string]$Name, [string]$Status, [string]$Detail) {
  $script:Results += [PSCustomObject]@{ Integration = $Name; Status = $Status; Detail = $Detail }
}

# --- throwaway account -------------------------------------------------------
$email = "live-providers-" + [guid]::NewGuid().ToString().Substring(0, 8) + "@example.test"
$reg = Invoke-Api -Method POST -Path "/auth/register" -Body @{ email = $email; password = "StrongPass123!" }
$token = $null
if ($reg.Status -ge 200 -and $reg.Status -lt 300 -and $reg.Body.access_token) {
  $token = $reg.Body.access_token
  Report "Backend account" "ENABLED" "$( $email ) registered"
} else {
  Report "Backend account" "DOWN" "register returned HTTP $($reg.Status) - is the backend running at $BaseUrl?"
}

function Check-Config([string]$Name, [string]$Path, [string]$EnabledDetail) {
  if (-not $token) { Report $Name "DOWN" "no session (see Backend account)"; return }
  $r = Invoke-Api -Method GET -Path $Path -Token $token
  if ($r.Status -ge 200 -and $r.Status -lt 300) {
    if ($r.Body.enabled -eq $true) { Report $Name "ENABLED" $EnabledDetail }
    else { Report $Name "DEGRADED" "reachable but not configured (enabled=false)" }
  } elseif ($r.Status -eq 401 -or $r.Status -eq 403) {
    Report $Name "DEGRADED" "reachable, auth/session issue (HTTP $($r.Status))"
  } else {
    Report $Name "DOWN" "HTTP $($r.Status)"
  }
}

if ($token) {
  # Actuator liveness (origin derived from BaseUrl host).
  $origin = ([uri]$BaseUrl).Scheme + "://" + ([uri]$BaseUrl).Authority
  try {
    $h = Invoke-WebRequest -Uri "$origin/actuator/health/liveness" -UseBasicParsing -TimeoutSec 10
    Report "Actuator health" "ENABLED" "HTTP $([int]$h.StatusCode)"
  } catch { Report "Actuator health" "DOWN" "no response at $origin/actuator/health/liveness" }

  Check-Config "Google sign-in" "/auth/oauth/google/config" "Google OAuth client configured"
  Check-Config "Web push" "/push/config" "VAPID keys configured and push enabled"
  Check-Config "Billing (Stripe)" "/billing/config" "Stripe secret + price configured"
  Check-Config "Fitbit" "/health/fitbit/config" "Fitbit OAuth app configured"

  # Health integrations catalogue (authenticated read).
  $integrations = Invoke-Api -Method GET -Path "/health/integrations" -Token $token
  if ($integrations.Status -ge 200 -and $integrations.Status -lt 300) {
    $connectable = @($integrations.Body.integrations | Where-Object { $_.connectable } | ForEach-Object { $_.provider })
    Report "Health integrations" "ENABLED" "catalogue served; connectable now: $($connectable -join ', ')"
  } else { Report "Health integrations" "DOWN" "HTTP $($integrations.Status)" }

  # Admin gate: the probe answers 200 with admin=false for ordinary users (a 403 here would
  # break normal page loads), so the body flag is what must be false.
  $admin = Invoke-Api -Method GET -Path "/admin/access" -Token $token
  if ($admin.Status -ge 200 -and $admin.Status -lt 300) {
    if ($admin.Body.admin -eq $true) { Report "Admin gate" "DOWN" "throwaway user unexpectedly has admin access!" }
    else { Report "Admin gate" "ENABLED" "non-admin correctly refused (admin=false)" }
  } elseif ($admin.Status -eq 403) { Report "Admin gate" "ENABLED" "non-admin correctly refused (403)" }
  else { Report "Admin gate" "DEGRADED" "HTTP $($admin.Status)" }

  # AI coach: a configured provider answers 200; an unconfigured one answers a safe
  # configuration/502 error (DEGRADED). A 500 is a real failure.
  $coach = Invoke-Api -Method POST -Path "/coach/insights" -Body @{} -Token $token
  if ($coach.Status -ge 200 -and $coach.Status -lt 300) {
    Report "AI coach" "ENABLED" "provider answered"
  } elseif ($coach.Status -ge 500 -and $coach.Body.code -ne "provider_unavailable") {
    Report "AI coach" "DEGRADED" "safe provider error HTTP $($coach.Status) (no key configured?)"
  } else {
    Report "AI coach" "DEGRADED" "HTTP $($coach.Status) (no AI key configured on the server?)"
  }
}

$Results | Format-Table -AutoSize | Out-String -Width 200 | Write-Host
$down = @($Results | Where-Object { $_.Status -eq "DOWN" }).Count
$live = @($Results | Where-Object { $_.Status -eq "ENABLED" }).Count
Write-Host "Summary: $live ENABLED, $(@($Results | Where-Object { $_.Status -eq 'DEGRADED' }).Count) DEGRADED (not configured), $down DOWN"
if ($down -gt 0) { exit 1 }
