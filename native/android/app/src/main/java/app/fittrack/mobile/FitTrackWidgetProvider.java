package app.fittrack.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.RemoteViews;

import java.util.Locale;

/**
 * Home-screen widget: today's steps, active days this week, and whether a workout
 * is already logged today. Data arrives via FitTrackWidgetPlugin (SharedPreferences);
 * tapping the widget opens the app at Today. With no data yet it shows zeroes —
 * the app updates it on every app-data load.
 */
public class FitTrackWidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        updateWidgets(context, manager, appWidgetIds);
    }

    public void updateWidgets(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        SharedPreferences prefs = context.getSharedPreferences(FitTrackWidgetPlugin.PREFS, Context.MODE_PRIVATE);
        int steps = prefs.getInt(FitTrackWidgetPlugin.KEY_STEPS, 0);
        int activeDays = prefs.getInt(FitTrackWidgetPlugin.KEY_ACTIVE_DAYS, 0);
        boolean workoutToday = prefs.getBoolean(FitTrackWidgetPlugin.KEY_WORKOUT_TODAY, false);

        for (int id : appWidgetIds) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_fittrack);
            views.setTextViewText(R.id.widget_steps, String.format(Locale.getDefault(), "%,d", steps));
            views.setTextViewText(R.id.widget_active_days, activeDays + (activeDays == 1 ? " day" : " days"));
            views.setTextViewText(R.id.widget_workout, workoutToday ? "Workout logged ✓" : "No workout yet today");

            Intent open = new Intent(context, MainActivity.class);
            open.setData(Uri.parse("fittrack://today"));
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pending = PendingIntent.getActivity(
                    context, id, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            views.setOnClickPendingIntent(R.id.widget_root, pending);
            manager.updateAppWidget(id, views);
        }
    }
}
