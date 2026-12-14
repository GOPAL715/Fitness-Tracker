# Verifies the Firebase client configuration dropped into the Android project.
# Usage (from repo root):  powershell -File scripts/verify-firebase-config.ps1
# Exit 0 = google-services.json present, parseable, and for app.fittrack.mobile.
$ErrorActionPreference = "Stop"
$jsonPath = Join-Path $PSScriptRoot "..\native\android\app\google-services.json"

if (-not (Test-Path $jsonPath)) {
    Write-Host "MISSING: native/android/app/google-services.json"
    Write-Host "Create a Firebase project (console.firebase.google.com), add an Android app"
    Write-Host "with package name app.fittrack.mobile, download google-services.json there,"
    Write-Host "then re-run this script. Steps: docs/store-release.md (Firebase setup)."
    exit 1
}

try {
    $config = Get-Content $jsonPath -Raw | ConvertFrom-Json
} catch {
    Write-Host "INVALID: google-services.json does not parse as JSON."
    exit 1
}

$projectId = $config.project_info.project_id
$clients = @($config.client)
$packageNames = @($clients | ForEach-Object { $_.client_info.android_client_info.package_name })
Write-Host "Firebase project_id : $projectId"
Write-Host "Android clients     : $($packageNames -join ', ')"

if ($packageNames -notcontains "app.fittrack.mobile") {
    Write-Host "WRONG APP: no client for app.fittrack.mobile - re-download the config for that app."
    exit 1
}
Write-Host "OK: google-services.json matches app.fittrack.mobile."
Write-Host "Next: set FCM_PROJECT_ID=$projectId and FCM_SERVICE_ACCOUNT_JSON=<service account json> on the backend (Render env), then rebuild: gradlew bundleRelease"
