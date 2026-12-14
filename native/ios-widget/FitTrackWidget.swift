import WidgetKit
import SwiftUI

/// Timeline provider for the FitTrack home-screen widget.
///
/// Data flow (v1): the main app writes today's aggregates (steps, active days,
/// workout-logged flag) into the App Group UserDefaults suite
/// (`group.app.fittrack.mobile`) from `widgetBridge.ts` via the shared sync —
/// the widget reads the same suite. Until the App Group is configured in Xcode
/// (steps in README.md), the widget renders zeroes, exactly like a fresh install.
struct FitTrackEntry: TimelineEntry {
    let date: Date
    let steps: Int
    let activeDays: Int
    let workoutToday: Bool
}

struct FitTrackTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> FitTrackEntry {
        FitTrackEntry(date: Date(), steps: 0, activeDays: 0, workoutToday: false)
    }

    func getSnapshot(in context: Context, completion: @escaping (FitTrackEntry) -> Void) {
        completion(currentEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<FitTrackEntry>) -> Void) {
        let entry = currentEntry()
        // Refresh at the next hour boundary; the app also pushes updates on load.
        let nextHour = Calendar.current.nextDate(
            after: Date(), matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? Date().addingTimeInterval(3600)
        completion(Timeline(entries: [entry], policy: .after(nextHour)))
    }

    private func currentEntry() -> FitTrackEntry {
        let defaults = UserDefaults(suiteName: "group.app.fittrack.mobile")
        return FitTrackEntry(
            date: Date(),
            steps: defaults?.integer(forKey: "steps_today") ?? 0,
            activeDays: defaults?.integer(forKey: "active_days_week") ?? 0,
            workoutToday: defaults?.bool(forKey: "workout_today") ?? false)
    }
}

struct FitTrackWidgetView: View {
    let entry: FitTrackEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("AI FitTrack").font(.caption).bold()
            Text("\(entry.steps.formatted()) steps today")
                .font(.title3).bold()
            Text("\(entry.activeDays) active \(entry.activeDays == 1 ? "day" : "days") this week")
                .font(.caption)
            Text(entry.workoutToday ? "Workout logged ✓" : "No workout yet today")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .containerBackground(Color(red: 0.043, green: 0.067, blue: 0.125), for: .widget)
    }
}

struct FitTrackWidget: Widget {
    let kind = "FitTrackWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: FitTrackTimelineProvider()) { entry in
            FitTrackWidgetView(entry: entry)
        }
        .configurationDisplayName("AI FitTrack")
        .description("Today's steps, active days this week, and your workout status.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct FitTrackWidgetBundle: WidgetBundle {
    var body: some Widget {
        FitTrackWidget()
    }
}
