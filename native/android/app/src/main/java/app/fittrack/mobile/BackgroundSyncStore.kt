package app.fittrack.mobile

import android.content.Context
import android.content.SharedPreferences

/**
 * Private storage for everything the background health worker needs: the API base URL, the
 * registered health device id, the bearer tokens, and the last run's outcome.
 *
 * This is the single source of truth for the session inside the Android shell's background path.
 * The backend rotates refresh tokens and revokes the whole family on reuse, so the worker cannot
 * keep its own copy: the web layer hands tokens here on sign-in/refresh and adopts whatever the
 * broker rotates while the app was in the background (see `adoptNativeAuthState` in apiClient.ts).
 */
class BackgroundSyncStore(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var baseUrl: String?
        get() = prefs.getString(KEY_BASE_URL, null)?.takeIf { it.isNotBlank() }
        set(value) = prefs.edit().apply {
            if (value.isNullOrBlank()) remove(KEY_BASE_URL) else putString(KEY_BASE_URL, value)
        }.apply()

    var deviceId: String?
        get() = prefs.getString(KEY_DEVICE_ID, null)?.takeIf { it.isNotBlank() }
        set(value) = prefs.edit().apply {
            if (value.isNullOrBlank()) remove(KEY_DEVICE_ID) else putString(KEY_DEVICE_ID, value)
        }.apply()

    var accessToken: String?
        get() = prefs.getString(KEY_ACCESS_TOKEN, null)?.takeIf { it.isNotBlank() }
        private set(value) = prefs.edit().apply {
            if (value.isNullOrBlank()) remove(KEY_ACCESS_TOKEN) else putString(KEY_ACCESS_TOKEN, value)
        }.apply()

    var refreshToken: String?
        get() = prefs.getString(KEY_REFRESH_TOKEN, null)?.takeIf { it.isNotBlank() }
        private set(value) = prefs.edit().apply {
            if (value.isNullOrBlank()) remove(KEY_REFRESH_TOKEN) else putString(KEY_REFRESH_TOKEN, value)
        }.apply()

    var enabled: Boolean
        get() = prefs.getBoolean(KEY_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_ENABLED, value).apply()

    /** Epoch millis of the last successful upload, or 0 when it has never run. */
    var lastSyncAt: Long
        get() = prefs.getLong(KEY_LAST_SYNC_AT, 0L)
        private set(value) = prefs.edit().putLong(KEY_LAST_SYNC_AT, value).apply()

    /** Number of records in the last successful upload. */
    var lastSyncSent: Int
        get() = prefs.getInt(KEY_LAST_SYNC_SENT, 0)
        private set(value) = prefs.edit().putInt(KEY_LAST_SYNC_SENT, value).apply()

    /** "ok", "error", or null when the worker has never finished a pass. */
    var lastSyncStatus: String?
        get() = prefs.getString(KEY_LAST_SYNC_STATUS, null)
        private set(value) = prefs.edit().apply {
            if (value == null) remove(KEY_LAST_SYNC_STATUS) else putString(KEY_LAST_SYNC_STATUS, value)
        }.apply()

    val hasCredentials: Boolean
        get() = !accessToken.isNullOrBlank() || !refreshToken.isNullOrBlank()

    fun saveTokens(access: String?, refresh: String?) {
        prefs.edit().apply {
            if (access.isNullOrBlank()) remove(KEY_ACCESS_TOKEN) else putString(KEY_ACCESS_TOKEN, access)
            if (refresh.isNullOrBlank()) remove(KEY_REFRESH_TOKEN) else putString(KEY_REFRESH_TOKEN, refresh)
        }.apply()
    }

    fun clearTokens() {
        prefs.edit().remove(KEY_ACCESS_TOKEN).remove(KEY_REFRESH_TOKEN).apply()
    }

    fun recordSyncSuccess(sent: Int) {
        prefs.edit()
            .putLong(KEY_LAST_SYNC_AT, System.currentTimeMillis())
            .putInt(KEY_LAST_SYNC_SENT, sent)
            .putString(KEY_LAST_SYNC_STATUS, "ok")
            .apply()
    }

    fun recordSyncFailure(status: String) {
        prefs.edit().putString(KEY_LAST_SYNC_STATUS, "error:$status").apply()
    }

    private companion object {
        const val PREFS_NAME = "fittrack_bg_sync"
        const val KEY_BASE_URL = "base_url"
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_ACCESS_TOKEN = "access_token"
        const val KEY_REFRESH_TOKEN = "refresh_token"
        const val KEY_ENABLED = "enabled"
        const val KEY_LAST_SYNC_AT = "last_sync_at"
        const val KEY_LAST_SYNC_SENT = "last_sync_sent"
        const val KEY_LAST_SYNC_STATUS = "last_sync_status"
    }
}
