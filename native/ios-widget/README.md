# iOS home-screen widget — source package

`FitTrackWidget.swift` is the complete WidgetKit widget (small/medium families:
steps today, active days this week, workout-logged status — mirroring the Android
widget). It is **not yet wired into the Xcode project**, deliberately: creating a
widget-extension target by hand-editing `project.pbxproj` blind (no Mac here to
compile-check) risks corrupting the project. Adding it in Xcode takes ~5 minutes:

1. Xcode → File → New → Target → **Widget Extension** (name it `FitTrackWidget`,
   uncheck “Include Configuration App Intent” if offered an older template).
2. Replace the generated `FitTrackWidget.swift` content with the file in this
   folder; delete the template's other widget files if prompted.
3. Both targets (App + widget extension) → Signing & Capabilities → add
   **App Groups** → `group.app.fittrack.mobile` (must match the suite name in
   `FitTrackWidget.swift`).
4. The main app must write the aggregates into that suite: `widgetBridge.ts`
   already publishes via the Android plugin; on iOS, add the suite write in
   `AppDelegate`/a tiny Capacitor plugin during the same Mac session (the
   web app's `publishWidgetData` is the single call site to mirror).
5. Build + run on device/simulator; add the widget from the home-screen editor.

Until step 4 lands, the widget renders zeroes — the same fresh-install state the
Android widget shows before the first sync.
