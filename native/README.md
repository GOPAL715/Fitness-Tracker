# Capacitor native shell

This directory is the **source configuration** for a Capacitor shell around the existing
web app. It is checked in so the mobile packaging is reviewable and reproducible; it is
**not compiled or signed in this repository**, because the build machine has no Android
SDK. The honest status is: configuration + web-side shell support + documentation,
with the generated `android/` and `ios/` projects produced by `cap add` on a machine
that has the SDKs.

## What it is

- One codebase: the shell bundles the same `dist/` Vite build that Vercel serves.
- No remote URL: the app does not load JavaScript from the network at launch, so the
  reviewed bundle is the bundle that runs.
- No secrets: the shell does not inject an API key. The web app reads its public build
  configuration exactly as it does on the web; user-only integration secrets stay on the
  backend.
- Safe-area support: the web build sets `viewport-fit=cover` and the shell marks the
  document (`data-shell="ios" | "android"`), so the header and content respect the notch
  and home indicator.

## Prerequisites (not present on this machine)

| Tool | Why |
| --- | --- |
| Node.js 20+ | Capacitor 7 CLI |
| Android Studio + Android SDK (compile/target 35) | generate and build `android/` |
| JDK 21 | Gradle/Android build |
| Xcode 15+ (macOS only) | generate and build `ios/` |

## Build

```bash
cd native
npm install
npm run build:web      # builds ..\dist with the same Vite config
npm run add:android    # one time: generates native/android
npm run sync           # rebuild web + copy into the native project
npm run open:android   # opens Android Studio
```

Then run the app on a device or emulator, and build a signed release from Android
Studio (Build → Generate Signed Bundle/APK). Keep the keystore **out of git**;
`native/.gitignore` excludes `*.keystore`, `*.jks` and `local.properties`.

For iOS: `npx cap add ios`, `npx cap sync ios`, then archive in Xcode. A free Apple
team is enough for device testing; App Store distribution needs a paid team.

## Backend configuration

The web app already talks to whatever `VITE_API_BASE_URL` it was built with. Two
server-side settings matter for a native origin:

1. **CORS** must allow the Capacitor origins (`https://localhost` on Android,
   `capacitor://localhost` on iOS) in addition to the deployed web origin.
2. **Push** still requires the server-side VAPID keys and
   `FITTRACK_PUSH_ENABLED=true`. The shell does not bundle a push key; without the
   server flag the app reports push as unavailable rather than pretending to subscribe.

Health data imported through the backend remains owner-scoped and is never written to a
third-party SDK by the shell.

## Watch-lite

A watch app is **not shipped**. The roadmap's "watch-lite" scope is a read-only glance
(step count, next session, readiness) and needs a native Wear OS / watchOS project plus
a device to verify. Rather than check in an unbuildable half-project, the boundary is
documented here: the web app exposes the same values through its authenticated API, and
the Phase 2 health companions remain the source of passive data. A watch client can be
added later without changing the server contract.

## Verification status

| Item | Status |
| --- | --- |
| Web build used as `webDir` | verified (`npm run build`) |
| Safe-area + shell detection | covered by `tests/nativeShell.test.ts` |
| `cap add android` / web sync | **verified** — project generation and asset sync succeed with this config (generated output stays gitignored) |
| Gradle build / signing / store submission | **not run here** — no Android SDK/JDK toolchain, operator keystore and accounts |
| Watch app | not shipped; scope documented above |
