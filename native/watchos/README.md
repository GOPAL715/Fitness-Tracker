# AI FitTrack watchOS glance app — source package

`FitTrackWatchApp.swift` is the complete watchOS app (today's steps from
HealthKit, read-only, mirroring the Wear OS glance app). It is **not yet wired
into the Xcode project**, deliberately: creating a watch target by hand-editing
`project.pbxproj` blind (no Mac here to compile-check) risks corrupting the
project. Adding it in Xcode on a Mac takes ~5 minutes:

1. Xcode → File → New → Target → **Watch App** (name it `FitTrackWatch`,
   bundle id `app.fittrack.mobile.watch` or keep the suggested child id).
2. Replace the generated app file's contents with `FitTrackWatchApp.swift`;
   delete template extras if prompted.
3. Signing & Capabilities (both targets) → add **HealthKit**; ensure the
   watch target has `NSHealthShareUsageDescription` in its Info plist
   ("AI FitTrack shows today's steps on your watch.").
4. Build + run on a watch simulator or paired device; approve the HealthKit
   read prompt on first launch.

Until then there is no watch build — the phone apps remain the product, and
the watch is purely a glance surface over data the phone already uploads.
