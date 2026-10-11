<#
  Live API smoke test for the AI FitTrack backend.

  Runs against a real, already-running stack (default http://localhost:8080/api/v1) with real
  PostgreSQL/Redis. Creates two throwaway accounts, exercises every feature family the frontend
  uses, checks ownership isolation, and prints a PASS/FAIL table plus a summary count.

  Usage:
    powershell -File scripts/qa-api-smoke.ps1

  Notes:
  - The accounts are random @example.test addresses; nothing real is touched and no existing user
    data is modified or deleted.
  - AI endpoints are exercised for their ERROR behaviour only (no API key is configured locally).
#>
param(
  [string]$BaseUrl = "http://localhost:8080/api/v1"
)

$ErrorActionPreference = "SilentlyContinue"
$script:Results = @()
$script:Pass = 0
$script:Fail = 0

function Invoke-Api {
  param(
    [string]$Method,
    [string]$Path,
    [object]$Body = $null,
    [string]$Token = $null,
    [string]$ContentType = "application/json",
    [string]$RawBody = $null
  )
  $headers = @{}
  if ($Token) { $headers["Authorization"] = "Bearer $Token" }
  $payload = $null
  if (-not [string]::IsNullOrEmpty($RawBody)) { $payload = $RawBody }
  elseif ($null -ne $Body) { $payload = (ConvertTo-Json $Body -Depth 8) }
  # A body parameter passed as an explicit $null makes Invoke-WebRequest attach an empty body,
  # which .NET refuses for GET/DELETE with a ProtocolViolationException before anything is sent.
  # The body is therefore only attached when one actually exists.
  $params = @{ Uri = ($BaseUrl + $Path); Method = $Method; Headers = $headers; UseBasicParsing = $true; TimeoutSec = 30 }
  if ($null -ne $payload) { $params["Body"] = $payload; $params["ContentType"] = $ContentType }
  try {
    $r = Invoke-WebRequest @params
    return @{ status = [int]$r.StatusCode; text = $r.Content }
  } catch {
    $resp = $_.Exception.Response
    if ($resp) {
      $errText = ""
      try {
        $sr = New-Object IO.StreamReader($resp.GetResponseStream())
        $errText = $sr.ReadToEnd()
      } catch { $errText = "" }
      return @{ status = [int]$resp.StatusCode; text = $errText }
    }
    return @{ status = 0; text = $_.Exception.Message }
  }
}

function Check {
  param(
    [string]$Name,
    [hashtable]$Result,
    [int[]]$Expected,
    [string]$Assert = ""
  )
  $statusOk = $Expected -contains [int]$Result.status
  $detail = "status=$($Result.status) expected=$($Expected -join '|')"
  # Every assertion is written as `param($r) { <expression> }`. Wrapping that text and invoking it
  # makes PowerShell bind the braces as a *default value for a scriptblock parameter*, so the
  # expression never runs and `& $sb` hands back an unevaluated ScriptBlock - and [bool] of any
  # non-null object is $true, so a false assertion would report PASS. The body is therefore
  # extracted from between the braces and evaluated as a bare expression.
  $assertOk = $true
  if ($Assert -and $statusOk) {
    $body = $Assert
    if ($body -match '^\s*param\s*\(') { $body = ($body -replace '^\s*param\s*\([^)]*\)\s*', '') }
    $body = $body.Trim()
    if ($body.StartsWith('{') -and $body.EndsWith('}')) { $body = $body.Substring(1, $body.Length - 2) }
    # A bare `return <expr>` at statement level emits the expression as a *value stream* rather
    # than evaluating it in place, so `(Json $r.text).code` never resolves and the lookup throws.
    # Dropping the leading `return` makes it an ordinary expression.
    $body = ($body -replace '^return\s+', '').Trim()
    try {
      $sb = [scriptblock]::Create("param(`$r) $body")
      $val = & $sb $Result
      if ($val -is [System.Management.Automation.ScriptBlock]) { $val = & $val $Result }
      $assertOk = [bool]$val
    } catch {
      $assertOk = $false
      $detail += " ASSERT_ERROR"
    }
    if (-not $assertOk) { $detail += " ASSERT_FAILED" }
  }
  $ok = $statusOk -and $assertOk
  if ($ok) { $script:Pass++ } else { $script:Fail++ }
  $script:Results += [pscustomobject]@{ Result = $(if ($ok) { "PASS" } else { "FAIL" }); Check = $Name; Detail = $detail }
  Write-Output ("CHECK $($ok): $Name [$detail]")
}

# ---------------------------------------------------------------- self-test of Check
# A harness that always reports PASS is worse than no harness: the previous revision of this
# function invoked the assertion text such that the braces bound as a scriptblock default value,
# the expression never ran, and every assertion reported PASS regardless of the response. These
# three cases prove the assertion path can actually fail before any real check is run:
#   false assertion -> FAIL, true assertion -> PASS, status mismatch -> FAIL.
# Json is not yet in scope here, so the sample payloads are compared as raw strings.
$script:Results = @()
$script:Pass = 0
$script:Fail = 0
$null = Check "SELFTEST false assertion must FAIL" @{ status = 200; text = '{"code":"request_failed"}' } 200 'param($r) { return $r.text -match "health_provider_unavailable" }'
$null = Check "SELFTEST true assertion must PASS" @{ status = 200; text = '{"code":"request_failed"}' } 200 'param($r) { return $r.text -match "request_failed" }'
$null = Check "SELFTEST status mismatch must FAIL" @{ status = 400; text = '{}' } 200 'param($r) { return $true }'
if ($script:Fail -ne 2 -or $script:Pass -ne 1) {
  $script:Results | Format-Table -AutoSize | Out-String | Write-Output
  Write-Output "SELFTEST BROKEN: expected 1 passed / 2 failed, got $($script:Pass) / $($script:Fail)"
  exit 2
}
Write-Output "SELFTEST OK: assertion path can fail (1 passed, 2 failed as intended)"
$script:Results = @()
$script:Pass = 0
$script:Fail = 0


function ConvertTo-PsObject($node) {
  # JavaScriptSerializer hands back Dictionary<string,object>/Object[]/ArrayList. Walk it into
  # PSCustomObject/object[] so callers can use normal PowerShell property and index access.
  if ($null -eq $node) { return $null }
  if ($node -is [System.Collections.IDictionary]) {
    $ht = [ordered]@{}
    foreach ($k in $node.Keys) { $ht[$k] = ConvertTo-PsObject $node[$k] }
    return [PSCustomObject]$ht
  }
  if ($node -is [object[]]) {
    return [object[]]($node | ForEach-Object { ConvertTo-PsObject $_ })
  }
  if ($node -is [System.Collections.ArrayList]) {
    return [object[]]($node | ForEach-Object { ConvertTo-PsObject $_ })
  }
  return $node
}

function Json([string]$jsonText) {
  # PS 5.1's ConvertFrom-Json cannot be given a depth and silently flattens anything below level 2, so a
  # response such as [{"id":"a","items":[...]}] parses as a single element and $arr[0].id resolves to the
  # whole id set. It also has no -Depth switch, so passing one throws and returns $null.
  # JavaScriptSerializer keeps the real shape; ConvertTo-PsObject restores property access.
  if ([string]::IsNullOrWhiteSpace($jsonText)) { return $null }
  try {
    if (-not $script:ser) {
      Add-Type -AssemblyName System.Web.Extensions
      $s = New-Object System.Web.Script.Serialization.JavaScriptSerializer
      $s.MaxJsonLength = [int]::MaxValue
      $script:ser = $s
    }
    return ConvertTo-PsObject ($script:ser.DeserializeObject($jsonText))
  } catch { return $null }
}

$stamp = Get-Random
$today = (Get-Date).ToString("yyyy-MM-dd")
$yesterday = (Get-Date).AddDays(-1).ToString("yyyy-MM-dd")

# ---------------------------------------------------------------- authentication
$regA = Invoke-Api -Method POST -Path "/auth/register" -Body @{ email = "smoke-a-$stamp@example.test"; password = "StrongPass123!" }
Check "register user A" $regA 200 'param($r) { $j = Json $r.text; return $j.access_token -and $j.refresh_token }'
$tokA = (Json $regA.text).access_token

$regB = Invoke-Api -Method POST -Path "/auth/register" -Body @{ email = "smoke-b-$stamp@example.test"; password = "StrongPass123!" }
Check "register user B" $regB 200 'param($r) { return (Json $r.text).access_token -ne $null }'
$tokB = (Json $regB.text).access_token

$badLogin = Invoke-Api -Method POST -Path "/auth/login" -Body @{ email = "smoke-a-$stamp@example.test"; password = "WrongPassword1!" }
Check "login with wrong password is rejected" $badLogin 400

$login = Invoke-Api -Method POST -Path "/auth/login" -Body @{ email = "smoke-a-$stamp@example.test"; password = "StrongPass123!" }
Check "login with correct password" $login 200 'param($r) { return (Json $r.text).access_token -ne $null }'

$refresh = Invoke-Api -Method POST -Path "/auth/refresh" -Body @{ refreshToken = (Json $regA.text).refresh_token }
Check "refresh rotates the token pair" $refresh 200 'param($r) { return (Json $r.text).refresh_token -ne $null }'
$tokA = (Json $refresh.text).access_token

$refreshReuse = Invoke-Api -Method POST -Path "/auth/refresh" -Body @{ refreshToken = (Json $regA.text).refresh_token }
Check "reusing a rotated refresh token is rejected" $refreshReuse 400

$me = Invoke-Api -Method GET -Path "/auth/me" -Token $tokA
Check "GET /auth/me" $me 200

$anon = Invoke-Api -Method GET -Path "/app-data"
Check "unauthenticated app-data is 401" $anon 401

# ---------------------------------------------------------------- profile
$appData = Invoke-Api -Method GET -Path "/app-data" -Token $tokA
Check "app-data returns a profile row for a new account" $appData 200 'param($r) { $j = Json $r.text; return ($j.profile -ne $null) -and $j.profile.id }'
$profileId = (Json $appData.text).profile.id

$profilePut = Invoke-Api -Method PUT -Path "/fitness-profile/$profileId" -Body @{
  display_name = "Smoke Tester"; goal = "Lose fat"; fitness_level = "Beginner"; equipment = "Full gym"
  limitations = "None"; activity_target = 3; weekly_minutes = 150; sleep_target_hours = 7
  step_target = 9000; calorie_target = 2200; protein_target_g = 140; water_target_oz = 90; target_weight_lb = 172
} -Token $tokA
Check "profile save (PUT)" $profilePut 200

$appData2 = Invoke-Api -Method GET -Path "/app-data" -Token $tokA
Check "saved profile persists across a fresh read" $appData2 200 'param($r) { return (Json $r.text).profile.display_name -eq "Smoke Tester" }'

$profileBad = Invoke-Api -Method PUT -Path "/fitness-profile/$profileId" -Body @{ activity_target = 0 } -Token $tokA
Check "out-of-range activity_target is a 400 with a message" $profileBad 400 'param($r) { return (Json $r.text).message -ne $null }'

$profileUnknown = Invoke-Api -Method PUT -Path "/fitness-profile/$profileId" -Body @{ sleep_target = 8 } -Token $tokA
Check "unknown profile field is rejected" $profileUnknown 400

$profileCross = Invoke-Api -Method PUT -Path "/fitness-profile/$profileId" -Body @{ goal = "Hack" } -Token $tokB
Check "user B cannot modify A profile (404)" $profileCross 404

# ---------------------------------------------------------------- workouts / sessions / templates
$workout = Invoke-Api -Method POST -Path "/workouts" -Body @{
  title = "Smoke Lift"; workout_type = "Strength"; duration_minutes = 45; calories_burned = 300
  intensity = "High"; workout_date = $yesterday; completed = $true; notes = "smoke"; perceived_effort = 7
} -Token $tokA
Check "create workout" $workout 200 'param($r) { return (Json $r.text).id }'
$workoutId = (Json $workout.text).id

$workouts = Invoke-Api -Method GET -Path "/workouts" -Token $tokA
Check "list workouts contains the new row" $workouts 200 'param($r) { return @((Json $r.text)).id -contains [string]$workoutId }'

$workoutUpdate = Invoke-Api -Method PUT -Path "/workouts/$workoutId" -Body @{ title = "Smoke Lift v2" } -Token $tokA
Check "update workout" $workoutUpdate 200 'param($r) { return (Json $r.text).title -eq "Smoke Lift v2" }'

$workoutCross = Invoke-Api -Method PUT -Path "/workouts/$workoutId" -Body @{ title = "Stolen" } -Token $tokB
Check "user B cannot modify A workout (404)" $workoutCross 404

$template = Invoke-Api -Method POST -Path "/workout-templates" -Body @{ name = "Smoke Template"; workout_type = "Strength"; estimated_minutes = 50; is_favorite = $false } -Token $tokA
Check "create workout template" $template 200 'param($r) { return (Json $r.text).id }'

$exerciseLibrary = Invoke-Api -Method GET -Path "/exercises" -Token $tokA
Check "exercise library is served" $exerciseLibrary 200 'param($r) { return @((Json $r.text)).Count -gt 0 }'
$exerciseList = @(Json $exerciseLibrary.text)
$exerciseId = $exerciseList[0].id

$sessionComplete = Invoke-Api -Method POST -Path "/workout-sessions/complete" -Body @{
  session = @{ title = "Smoke Session"; workout_type = "Strength"; session_date = $yesterday; duration_minutes = 60; completed = $true }
  exercises = @(@{
    exercise_id = $exerciseId; order_index = 0
    sets = @(@{ set_number = 1; reps = 8; weight = 95; completed = $true })
  })
} -Token $tokA
# The composite endpoint returns snake_case (child_count) rather than camelCase, so asserting on
# $j.childCount can never pass. child_count is the number of *exercises* written, not sets - the
# backend's own WorkoutSessionAcceptanceTest asserts exactly 1 for a single-exercise payload - so
# the smoke test sends one exercise and expects exactly 1.
Check "composite workout session complete" $sessionComplete 200 {
  param($r) {
    $j = Json $r.text
    $children = if ($null -ne $j.child_count) { $j.child_count } else { $j.childCount }
    return ($j.id -or $j.session) -and ([int]$children -eq 1)
  }
}

$planCreate = Invoke-Api -Method POST -Path "/plan-sessions" -Body @{ day_index = 1; title = "Leg day"; workout_type = "Strength"; intensity = "High"; duration_minutes = 40; completed = $false } -Token $tokA
Check "create plan session" $planCreate 200

$record = Invoke-Api -Method POST -Path "/personal-records" -Body @{ exercise = "Smoke Squat"; record_value = 225; unit = "lb"; achieved_date = $yesterday } -Token $tokA
Check "create personal record" $record 200

# ---------------------------------------------------------------- body metrics + water
$bodyMetric = Invoke-Api -Method POST -Path "/body-metrics" -Body @{ metric_date = $yesterday; weight_lb = 181.2; body_fat_pct = 16.5; waist_in = 33 } -Token $tokA
Check "record body metric" $bodyMetric 200

$bodyBad = Invoke-Api -Method POST -Path "/body-metrics" -Body @{ metric_date = "$((Get-Date).AddDays(-2).ToString('yyyy-MM-dd'))"; weight_lb = -5 } -Token $tokA
Check "non-positive weight is rejected" $bodyBad 400

$water = Invoke-Api -Method POST -Path "/water" -Body @{ amount = 12 } -Token $tokA
Check "log water" $water 200

# ---------------------------------------------------------------- nutrition
$foods = Invoke-Api -Method GET -Path "/foods" -Token $tokA
Check "food catalog is served" $foods 200 'param($r) { return @((Json $r.text)).Count -gt 0 }'
$foodList = @(Json $foods.text)
$foodId = $foodList[0].id

$meal = Invoke-Api -Method POST -Path "/meals/complete" -Body @{
  meal = @{ meal_date = $today; meal_type = "LUNCH"; name = "Smoke Meal"; source = "manual" }
  items = @(@{ food_id = $foodId; grams = 120; quantity = 1 })
} -Token $tokA
Check "create meal with items (composite)" $meal 200 'param($r) { $j = Json $r.text; return $j.id -or $j.meal -or $j.meal_id }'

$meals = Invoke-Api -Method GET -Path "/meals" -Token $tokA
Check "list meals contains the new meal" $meals 200 'param($r) { return @((Json $r.text)).Count -gt 0 }'
$mealList = @(Json $meals.text)
$mealId = $mealList[0].id
if ($mealId) {
  $mealUpdate = Invoke-Api -Method PUT -Path "/meals/$mealId" -Body @{ name = "Smoke Meal Renamed" } -Token $tokA
  Check "update meal" $mealUpdate 200 'param($r) { return (Json $r.text).name -eq "Smoke Meal Renamed" }'
}

# ---------------------------------------------------------------- goals
$goal = Invoke-Api -Method POST -Path "/goals" -Body @{
  goal_type = "Lose Weight"; title = "Smoke Goal"; start_value = 181; target_value = 175
  current_value = 181; unit = "lb"; start_date = $yesterday; target_date = "2026-12-31"; status = "active"
} -Token $tokA
Check "create goal" $goal 200 'param($r) { return (Json $r.text).id }'
$goalId = (Json $goal.text).id

$goalBad = Invoke-Api -Method POST -Path "/goals" -Body @{ title = "Bad"; start_value = 1; target_value = 1; start_date = $yesterday; target_date = "2026-12-31"; status = "active" } -Token $tokA
Check "goal with equal start/target is rejected" $goalBad 400

$goalStatus = Invoke-Api -Method POST -Path "/goals" -Body @{ title = "Bad status"; status = "wobbly" } -Token $tokA
Check "invalid goal status is rejected" $goalStatus 400

# ---------------------------------------------------------------- habits
$habit = Invoke-Api -Method POST -Path "/habits" -Body @{ name = "Smoke Habit"; target_per_week = 5; icon = "flame"; color = "#38bdf8"; active = $true } -Token $tokA
Check "create habit" $habit 200 'param($r) { return (Json $r.text).id }'
$habitId = (Json $habit.text).id

$habitLog = Invoke-Api -Method POST -Path "/habit-logs" -Body @{ habit_id = $habitId; log_date = $yesterday; completed = $true } -Token $tokA
Check "habit check-in" $habitLog 200

$habitFuture = Invoke-Api -Method POST -Path "/habit-logs" -Body @{ habit_id = $habitId; log_date = "2099-01-01"; completed = $true } -Token $tokA
Check "future-dated check-in is rejected" $habitFuture 400

$habitTarget = Invoke-Api -Method POST -Path "/habits" -Body @{ name = "Bad target"; target_per_week = 0 } -Token $tokA
Check "habit target below 1 is rejected" $habitTarget 400

# ---------------------------------------------------------------- reminders + preferences
$reminder = Invoke-Api -Method POST -Path "/reminders" -Body @{
  type = "hydration"; title = "Drink water"; message = "Time to hydrate"; scheduled_time = "10:00:00"
  days_of_week = "1,2,3,4,5"; enabled = $true; timezone = "Asia/Kolkata"; recurrence = "daily"
} -Token $tokA
Check "create reminder" $reminder 200 'param($r) { return (Json $r.text).id }'
$reminderId = (Json $reminder.text).id

$schedule = Invoke-Api -Method GET -Path "/reminders/schedule" -Token $tokA
Check "reminder schedule endpoint" $schedule 200

$history = Invoke-Api -Method GET -Path "/reminders/$reminderId/delivery-history" -Token $tokA
# The endpoint returns a paged envelope whose `attempts` array is legitimately empty for a reminder
# that has never been delivered. Asserting `-ne $null` on an empty collection is false, so assert
# the envelope contract instead: the key exists and the paging fields are present.
Check "reminder delivery history" $history 200 {
  param($r) {
    $j = Json $r.text
    return $j.PSObject.Properties.Name -contains "attempts" -and $null -ne $j.limit
  }
}

$reschedule = Invoke-Api -Method POST -Path "/reminders/$reminderId/reschedule" -Body @{} -Token $tokA
Check "reminder reschedule" $reschedule 200 'param($r) { return (Json $r.text).next_occurrence_at }'

$reminderCross = Invoke-Api -Method GET -Path "/reminders/$reminderId" -Token $tokB
Check "user B cannot read A reminder (404)" $reminderCross 404

$reminderBadTime = Invoke-Api -Method POST -Path "/reminders" -Body @{ title = "Bad time"; scheduled_time = "not-a-time"; enabled = $true } -Token $tokA
Check "malformed scheduled_time is a clean 400" $reminderBadTime 400

$prefs = Invoke-Api -Method GET -Path "/notification-preferences" -Token $tokA
Check "read notification preferences" $prefs 200

$prefsPut = Invoke-Api -Method PUT -Path "/notification-preferences" -Body @{
  pushEnabled = $true; reminderNotificationsEnabled = $true; quietHoursEnabled = $true
  quietHoursStart = "22:00"; quietHoursEnd = "07:00"; timezone = "Asia/Kolkata"
} -Token $tokA
Check "save notification preferences" $prefsPut 200

$prefsReadBack = Invoke-Api -Method GET -Path "/notification-preferences" -Token $tokA
Check "saved preferences persist" $prefsReadBack 200 'param($r) { return (Json $r.text).quietHoursEnabled -eq $true }'

# ---------------------------------------------------------------- push
$pushConfig = Invoke-Api -Method GET -Path "/push/config" -Token $tokA
Check "push config endpoint" $pushConfig 200 'param($r) { return (Json $r.text).enabled -ne $null }'

$pushEndpointUrl = "https://fcm.googleapis.com/fcm/send/smoke-$stamp"
$pushSub = Invoke-Api -Method POST -Path "/push/subscriptions" -Body @{
  endpoint = $pushEndpointUrl
  # RFC 8291: a 65-byte uncompressed P-256 point and a 16-byte auth secret, base64url unpadded.
  p256dh = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4_QEE"
  auth = "AQIDBAUGBwgJCgsMDQ4PEA"
} -Token $tokA
Check "register push subscription" $pushSub 200 'param($r) { return (Json $r.text).id }'
Check "push subscription response omits p256dh/auth_secret" $pushSub 200 'param($r) { $t = [string]$r.text; return ($t -notmatch "p256dh") -and ($t -notmatch "auth_secret") }'

$pushList = Invoke-Api -Method GET -Path "/push/subscriptions" -Token $tokA
Check "list push subscriptions" $pushList 200 'param($r) { return @((Json $r.text)).Count -ge 1 }'

$pushDelete = Invoke-Api -Method DELETE -Path ("/push/subscriptions?endpoint=" + [uri]::EscapeDataString($pushEndpointUrl)) -Token $tokA
Check "delete push subscription" $pushDelete 200

# ---------------------------------------------------------------- health integrations
$integrations = Invoke-Api -Method GET -Path "/health/integrations" -Token $tokA
Check "health integrations catalogue" $integrations 200 'param($r) { return @(Json $r.text).integrations.Count -ge 4 }'
Check "no credential-shaped fields in integrations payload" $integrations 200 'param($r) { $t = [string]$r.text; return ($t -notmatch "access_token") -and ($t -notmatch "client_secret") -and ($t -notmatch "sync_cursor") }'

$device = Invoke-Api -Method POST -Path "/health/devices" -Body @{ provider = "health-connect"; device_name = "Smoke Phone"; device_type = "phone" } -Token $tokA
Check "connect health provider" $device 200 'param($r) { return (Json $r.text).id }'
$deviceId = (Json $device.text).id

$deviceBad = Invoke-Api -Method POST -Path "/health/devices" -Body @{ provider = "not-a-real-provider"; device_name = "X" } -Token $tokA
Check "unknown provider is rejected" $deviceBad 400

$sync = Invoke-Api -Method POST -Path "/health/devices/$deviceId/sync" -Body @{} -Token $tokA
# This deployment configures no server-side provider connector, so HealthSyncService returns
# SyncResult(errorCategory=unavailable); the controller throws HealthProviderException and the
# global handler maps it to health_provider_unavailable (not a bare 500, which is what the
# handler exists to prevent). The contract under test is therefore: a categorised 502 whose
# code names the category, and never a 500.
# A real connector failure throws HealthProviderException, which maps to
# health_provider_<category> and is covered by the backend's own integration tests.
Check "sync without a connector returns a categorised 502, not a 500" $sync 502 {
  param($r) {
    $j = Json $r.text
    # The category must survive to the client: an opaque "request_failed" would leave the app unable
    # to tell "this deployment has no connector configured" from "the provider is temporarily down".
    return ($j.code -eq "health_provider_unavailable") -and ($j.message -ne $null)
  }
}

$integrations2 = Invoke-Api -Method GET -Path "/health/integrations" -Token $tokA
Check "failed sync is reflected in the connection state" $integrations2 200 'param($r) { $hc = @(Json $r.text).integrations | Where-Object { $_.provider -eq "health-connect" }; return $hc.connection_state -eq "sync_failed" }'

$disconnect = Invoke-Api -Method DELETE -Path "/health/devices/$deviceId" -Token $tokA
Check "disconnect removes the connection and retains history" $disconnect 200 'param($r) { $j = Json $r.text; return ($j.disconnected -eq $true) -and ($j.imported_history_retained -eq $true) }'

$integrations3 = Invoke-Api -Method GET -Path "/health/integrations" -Token $tokA
Check "provider reads disconnected after disconnect" $integrations3 200 'param($r) { $hc = @(Json $r.text).integrations | Where-Object { $_.provider -eq "health-connect" }; return $hc.connection_state -eq "disconnected" }'

# ---------------------------------------------------------------- analytics + calendar
foreach ($path in @("/analytics/dashboard", "/analytics/trends", "/analytics/progress", "/analytics/weekly", "/analytics/nutrition", "/analytics/habits", "/analytics/body", "/analytics/workouts", "/analytics/ai-usage")) {
  $res = Invoke-Api -Method GET -Path $path -Token $tokA
  Check "GET $path" $res 200
}
$cal = Invoke-Api -Method GET -Path "/calendar/summary?from=$yesterday&to=$today" -Token $tokA
Check "GET /calendar/summary" $cal 200

# ---------------------------------------------------------------- AI endpoints (no key configured)
$coach = Invoke-Api -Method POST -Path "/coach/insights" -Body @{ question = "How should I train this week?"; window_days = 7 } -Token $tokA
# PowerShell has no literal `@("a","b")` expression: `@(...)` is splatting syntax, so
# `$j.code -in @("a","b")` is a parse error. Grouped into an array variable first.
Check "coach insights succeeds or fails with a structured AI error" $coach 200, 502, 429 'param($r) { $codes = @("ai_provider_unavailable","ai_quota_exceeded","rate_limited"); if ([int]$r.status -eq 200) { return (Json $r.text).request_id -ne $null }; $j = Json $r.text; return $codes -contains $j.code }'

$longQuestion = "x" * 600
$coachBad = Invoke-Api -Method POST -Path "/coach/insights" -Body @{ question = $longQuestion; window_days = 7 } -Token $tokA
Check "oversized coach question is rejected" $coachBad 400

# ---------------------------------------------------------------- scanner upload validation
$qaBoundary = "qa-smoke-boundary"
$badImageBody = "--$qaBoundary`r`n" +
  "Content-Disposition: form-data; name=`"file`"; filename=`"notes.txt`"`r`n" +
  "Content-Type: text/plain`r`n`r`n" +
  "this is not an image`r`n" +
  "--$qaBoundary--`r`n"
$scannerBadFile = Invoke-Api POST "/food-scans" -Token $tokA -ContentType "multipart/form-data; boundary=$qaBoundary" -RawBody $badImageBody
Check "scanner rejects a non-image upload" $scannerBadFile 400

# ---------------------------------------------------------------- final read
$appDataFinal = Invoke-Api -Method GET -Path "/app-data" -Token $tokA
Check "final app-data read returns every feature family" $appDataFinal 200 'param($r) { $j = Json $r.text; return ($j.profile -ne $null) -and (@($j.workouts).Count -gt 0) -and (@($j.meals).Count -gt 0) -and (@($j.goals).Count -gt 0) -and (@($j.habits).Count -gt 0) -and (@($j.reminders).Count -gt 0) }'

# ---------------------------------------------------------------- report
$script:Results | Format-Table -AutoSize | Out-String -Width 240 | Write-Host
Write-Host "TOTAL: $($script:Pass) passed, $($script:Fail) failed, $($script:Pass + $script:Fail) checks"
if ($script:Fail -gt 0) { exit 1 } else { exit 0 }




