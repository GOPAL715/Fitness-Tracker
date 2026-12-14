# One-time Play upload-key generation: creates native/signing/upload-key.jks and
# key.properties (both gitignored). Run once, back the whole signing/ folder up
# somewhere safe, and never commit it. If it already exists this script aborts.
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$signing = Join-Path $here "..\native\signing"
$keystore = Join-Path $signing "upload-key.jks"
$props = Join-Path $signing "key.properties"
if ((Test-Path $keystore) -or (Test-Path $props)) {
    Write-Host "Signing material already exists in $signing - aborting (delete it deliberately to regenerate)."
    exit 1
}
New-Item -ItemType Directory -Force -Path $signing | Out-Null
$password = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N").Substring(0, 12)
$keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"
if (-not (Test-Path $keytool)) { $keytool = "keytool" }
& $keytool -genkeypair -keystore $keystore -alias upload -keyalg RSA -keysize 2048 `
    -validity 10000 -storepass $password -keypass $password `
    -dname "CN=AI FitTrack, O=FitTrack, C=IN"
if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
@(
    # Forward slashes: Java Properties reads backslashes as escapes (\U... breaks).
    "storeFile=$($keystore.Replace('\', '/'))"
    "storePassword=$password"
    "keyAlias=upload"
    "keyPassword=$password"
) | Set-Content -Encoding ascii $props
Write-Host "Created $keystore and $props"
Write-Host "BACK UP the signing/ folder now - losing this key means a Google reset request."
