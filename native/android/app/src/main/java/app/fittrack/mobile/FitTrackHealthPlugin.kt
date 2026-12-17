package app.fittrack.mobile

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.firebase.FirebaseApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray

/**
 * In-shell Health Connect bridge: reads steps / active calories / weight / body fat (aggregated
 * per day by [HealthConnectReader]) for the web layer, and brokers the session + scheduling for
 * the background worker in [BackgroundSyncWorker].
 *
 * Tokens: the web layer calls [storeAuth] whenever it signs in / rotates / signs out, and
 * [refreshAuth] instead of refreshing over fetch itself. [BackgroundSyncEngine.refreshTokens] is
 * the only code that rotates refresh tokens in the Android shell, so the rotating-token family on
 * the server never sees the same refresh token presented twice (worker vs. open app).
 */
@CapacitorPlugin(name = "FitTrackHealth")
class FitTrackHealthPlugin : Plugin() {

    private val scope = CoroutineScope(Dispatchers.IO)
    private val client: HealthConnectClient by lazy { HealthConnectClient.getOrCreate(context) }
    private val backgroundStore: BackgroundSyncStore by lazy { BackgroundSyncStore(context) }

    @PluginMethod
    fun available(call: PluginCall) {
        val status = HealthConnectClient.getSdkStatus(context)
        val ret = JSObject()
        ret.put("available", status == HealthConnectClient.SDK_AVAILABLE)
        if (status == HealthConnectClient.SDK_AVAILABLE) {
            scope.launch {
                ret.put("granted", HealthConnectReader.hasAllPermissions(client))
                call.resolve(ret)
            }
        } else {
            ret.put("granted", false)
            call.resolve(ret)
        }
    }

    private var permissionLauncher: androidx.activity.result.ActivityResultLauncher<Set<String>>? = null
    private var pendingPermissionCall: PluginCall? = null

    override fun load() {
        permissionLauncher = bridge.activity.registerForActivityResult(
            PermissionController.createRequestPermissionResultContract(),
        ) { granted ->
            val call = pendingPermissionCall ?: return@registerForActivityResult
            pendingPermissionCall = null
            val ret = JSObject()
            ret.put("granted", granted.containsAll(HealthConnectReader.PERMISSIONS))
            call.resolve(ret)
        }
    }

    /**
     * Whether Firebase is initialized (google-services.json was present at build time).
     * The web layer gates PushNotifications behind this: the Capacitor push plugin calls
     * FirebaseMessaging.getInstance(), which CRASHES the process when no FirebaseApp
     * exists — a JS try/catch cannot recover from that. getApps() is safe either way.
     */
    @PluginMethod
    fun isPushAvailable(call: PluginCall) {
        val ret = JSObject()
        ret.put("available", FirebaseApp.getApps(context).isNotEmpty())
        call.resolve(ret)
    }

    @PluginMethod
    fun requestHealthPermissions(call: PluginCall) {
        val launcher = permissionLauncher
        if (launcher == null) {
            call.resolve(JSObject().put("granted", false))
            return
        }
        pendingPermissionCall = call
        launcher.launch(HealthConnectReader.PERMISSIONS)
    }

    @PluginMethod
    fun readLast30Days(call: PluginCall) {
        scope.launch {
            try {
                val read = HealthConnectReader.readLast30Days(client)
                val ret = JSObject()
                // Put the JSONArray itself. JSArray.from(String) treats the JSON text as a
                // non-array Object and returns null, silently dropping every record from the
                // response — the "sync runs cleanly but never uploads steps" bug.
                ret.put("records", read.records)
                ret.put("deletedIds", JSONArray())
                ret.put("timezone", read.timezone)
                // Kept for bridge-shape compatibility; aggregation re-reads every sync, so no
                // changes token is needed and the web layer skips confirmSynced on an empty token.
                ret.put("nextToken", "")
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject(e.message ?: "Health Connect read failed")
            }
        }
    }

    /**
     * Cheap live poll for the Today screen: today's running Health Connect totals (steps +
     * active calories), one aggregate call, no upload. The web layer polls this every few
     * seconds while the app is open and visible so the step count climbs as the user walks;
     * the periodic full sync still uploads the same totals to the account.
     */
    @PluginMethod
    fun readTodayTotals(call: PluginCall) {
        scope.launch {
            try {
                val status = HealthConnectClient.getSdkStatus(context)
                if (status != HealthConnectClient.SDK_AVAILABLE) {
                    call.resolve(JSObject().put("available", false).put("granted", false))
                    return@launch
                }
                if (!HealthConnectReader.hasAllPermissions(client)) {
                    call.resolve(JSObject().put("available", true).put("granted", false))
                    return@launch
                }
                val today = HealthConnectReader.readToday(client)
                val ret = JSObject()
                ret.put("available", true)
                ret.put("granted", true)
                ret.put("date", today.date)
                ret.put("timezone", today.timezone)
                // Absent key = Health Connect had no total for that metric; never coerce to zero.
                today.steps?.let { ret.put("steps", it) }
                today.activeCalories?.let { ret.put("activeCalories", it) }
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject(e.message ?: "Health Connect read failed")
            }
        }
    }

    /** Retained for web-layer compatibility; aggregation needs no changes token. */
    @PluginMethod
    fun confirmSynced(call: PluginCall) {
        call.resolve(JSObject())
    }

    // ---------------------------------------------------------------------------------------
    // Session broker for automatic background sync
    // ---------------------------------------------------------------------------------------

    /**
     * Mirrors the web layer's token pair into the shell's private store. Called on sign-in,
     * rotation, and sign-out. Passing no access/refresh token (sign-out) clears the store and
     * disarms the background worker, so a signed-out phone never keeps syncing.
     */
    @PluginMethod
    fun storeAuth(call: PluginCall) {
        val access = call.getString("accessToken")?.takeIf { it.isNotBlank() }
        val refresh = call.getString("refreshToken")?.takeIf { it.isNotBlank() }
        call.getString("baseUrl")?.takeIf { it.isNotBlank() }?.let { backgroundStore.baseUrl = it }
        if (access == null && refresh == null) {
            backgroundStore.clearTokens()
            backgroundStore.enabled = false
            BackgroundSyncWorker.cancel(context)
        } else {
            backgroundStore.saveTokens(access, refresh)
        }
        call.resolve(JSObject().put("ok", true))
    }

    /** Lets the web layer adopt tokens rotated by the background worker while the app was away. */
    @PluginMethod
    fun getAuthState(call: PluginCall) {
        val ret = JSObject()
        backgroundStore.accessToken?.let { ret.put("accessToken", it) }
        backgroundStore.refreshToken?.let { ret.put("refreshToken", it) }
        ret.put("lastSyncAt", backgroundStore.lastSyncAt)
        ret.put("enabled", backgroundStore.enabled)
        call.resolve(ret)
    }

    /**
     * Rotates the stored refresh token through the single broker. Resolves `{ok:false}` (never
     * rejects) when the pair cannot be refreshed; `permanent` says whether signing in again is
     * required. Network failures keep the stored tokens so a later attempt can succeed.
     */
    @PluginMethod
    fun refreshAuth(call: PluginCall) {
        scope.launch {
            val result = BackgroundSyncEngine.refreshTokens(context)
            val ret = JSObject()
            ret.put("ok", result.ok)
            ret.put("permanent", result.permanent)
            result.accessToken?.let { ret.put("accessToken", it) }
            result.refreshToken?.let { ret.put("refreshToken", it) }
            call.resolve(ret)
        }
    }

    /**
     * Arms automatic background sync: remembers the API base URL + registered health device id
     * and schedules the periodic worker (once credentials are present). Safe to call repeatedly.
     */
    @PluginMethod
    fun enableBackgroundSync(call: PluginCall) {
        call.getString("baseUrl")?.takeIf { it.isNotBlank() }?.let { backgroundStore.baseUrl = it }
        call.getString("deviceId")?.takeIf { it.isNotBlank() }?.let { backgroundStore.deviceId = it }
        val canRun = backgroundStore.baseUrl != null &&
            backgroundStore.deviceId != null &&
            backgroundStore.hasCredentials
        backgroundStore.enabled = canRun
        if (canRun) BackgroundSyncWorker.schedule(context) else BackgroundSyncWorker.cancel(context)
        val ret = JSObject()
        ret.put("enabled", canRun)
        ret.put("lastSyncAt", backgroundStore.lastSyncAt)
        call.resolve(ret)
    }

    @PluginMethod
    fun disableBackgroundSync(call: PluginCall) {
        backgroundStore.enabled = false
        BackgroundSyncWorker.cancel(context)
        call.resolve(JSObject().put("enabled", false))
    }

    /** Last background pass outcome, for the Profile health card's status line. */
    @PluginMethod
    fun backgroundSyncStatus(call: PluginCall) {
        val ret = JSObject()
        ret.put("enabled", backgroundStore.enabled)
        ret.put("lastSyncAt", backgroundStore.lastSyncAt)
        ret.put("lastSyncSent", backgroundStore.lastSyncSent)
        backgroundStore.lastSyncStatus?.let { ret.put("lastSyncStatus", it) }
        call.resolve(ret)
    }
}
