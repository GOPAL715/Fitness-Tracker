package app.fittrack.mobile;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Bridge for the home-screen widget: the web app publishes today's aggregate
 * numbers (steps, active days this week, workout logged today) after each
 * app-data load; this plugin stores them locally and refreshes widget instances.
 * Only aggregates cross the bridge — no health records, no tokens.
 */
@CapacitorPlugin(name = "FitTrackWidget")
public class FitTrackWidgetPlugin extends Plugin {

    static final String PREFS = "fittrack_widget_data";
    static final String KEY_STEPS = "steps_today";
    static final String KEY_ACTIVE_DAYS = "active_days_week";
    static final String KEY_WORKOUT_TODAY = "workout_today";

    @PluginMethod
    public void setData(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit()
                .putInt(KEY_STEPS, call.getInt("stepsToday", 0))
                .putInt(KEY_ACTIVE_DAYS, call.getInt("activeDaysThisWeek", 0))
                .putBoolean(KEY_WORKOUT_TODAY, call.getBoolean("workoutToday", false))
                .apply();
        AppWidgetManager manager = AppWidgetManager.getInstance(getContext());
        int[] ids = manager.getAppWidgetIds(new ComponentName(getContext(), FitTrackWidgetProvider.class));
        if (ids.length > 0) {
            new FitTrackWidgetProvider().updateWidgets(getContext(), manager, ids);
        }
        JSObject ret = new JSObject();
        ret.put("stored", true);
        call.resolve(ret);
    }
}
