package app.fittrack.mobile

import android.content.Context
import androidx.activity.result.contract.ActivityResultContracts
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.changes.DeletionChange
import androidx.health.connect.client.changes.UpsertionChange
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.ChangesTokenRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.firebase.FirebaseApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/**
 * In-shell Health Connect bridge: reads steps / active calories / weight / body fat
 * (the four types the FitTrack ingest contract accepts, in native units) and hands
 * them to the web layer, which uploads via the existing ingest endpoint. Delta sync
 * uses the Health Connect changes API; the next token is persisted by the web layer
 * via [confirmSynced] only after a successful upload, so a failed upload replays.
 */
@CapacitorPlugin(name = "FitTrackHealth")
class FitTrackHealthPlugin : Plugin() {

    private val scope = CoroutineScope(Dispatchers.IO)
    private val client: HealthConnectClient by lazy { HealthConnectClient.getOrCreate(context) }

    private val permissions = setOf(
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class),
        HealthPermission.getReadPermission(WeightRecord::class),
        HealthPermission.getReadPermission(BodyFatRecord::class),
    )

    private val recordTypes: Set<kotlin.reflect.KClass<out Record>> = setOf(
        StepsRecord::class,
        ActiveCaloriesBurnedRecord::class,
        WeightRecord::class,
        BodyFatRecord::class,
    )

    @PluginMethod
    fun available(call: PluginCall) {
        val status = HealthConnectClient.getSdkStatus(context)
        val ret = JSObject()
        ret.put("available", status == HealthConnectClient.SDK_AVAILABLE)
        if (status == HealthConnectClient.SDK_AVAILABLE) {
            scope.launch {
                val granted = client.permissionController.getGrantedPermissions()
                ret.put("granted", granted.containsAll(permissions))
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
        // Health Connect alpha06 exposes permissions only as an ActivityResultContract.
        permissionLauncher = bridge.activity.registerForActivityResult(
            PermissionController.createRequestPermissionResultContract(),
        ) { granted ->
            val call = pendingPermissionCall ?: return@registerForActivityResult
            pendingPermissionCall = null
            val ret = JSObject()
            ret.put("granted", granted.containsAll(permissions))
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
        launcher.launch(permissions)
    }

    @PluginMethod
    fun readLast30Days(call: PluginCall) {
        scope.launch {
            try {
                val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val storedToken = prefs.getString(KEY_CHANGES_TOKEN, null)
                val (records, deleted, nextToken) = try {
                    if (storedToken == null) {
                        // First sync: mint the changes token BEFORE the backfill read so
                        // records landing during the read arrive via the next delta call,
                        // and backfill the trailing 30 days. (Minting a token and then
                        // reading changes from it returns nothing by construction — the
                        // physical-smoke "syncs fine, never any steps" bug.)
                        val freshToken = client.getChangesToken(ChangesTokenRequest(recordTypes, emptySet()))
                        Triple(readAll(), JSONArray(), freshToken)
                    } else {
                        // Merge the 30-day backfill with the delta on every sync: a token
                        // minted by an earlier (buggy or empty) sync must not hide records
                        // written before it. The server upserts by record id, so replaying
                        // the backfill each sync is idempotent.
                        val delta = readChanges(storedToken)
                        val merged = JSONArray()
                        val backfill = readAll()
                        for (i in 0 until backfill.length()) merged.put(backfill.get(i))
                        for (i in 0 until delta.first.length()) merged.put(delta.first.get(i))
                        Triple(merged, delta.second, delta.third)
                    }
                } catch (e: Exception) {
                    val fresh = readChanges(null)
                    Triple(readAll(), JSONArray(), fresh.third)
                }
                val ret = JSObject()
                ret.put("records", JSArray.from(records.toString()))
                ret.put("deletedIds", JSArray.from(deleted.toString()))
                ret.put("timezone", ZoneId.systemDefault().id)
                ret.put("nextToken", nextToken)
                call.resolve(ret)
            } catch (e: Exception) {
                call.reject(e.message ?: "Health Connect read failed")
            }
        }
    }

    @PluginMethod
    fun confirmSynced(call: PluginCall) {
        val token = call.getString("token")
        if (token != null) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(KEY_CHANGES_TOKEN, token).apply()
        }
        call.resolve(JSObject())
    }

    private suspend fun readChanges(storedToken: String?): Triple<JSONArray, JSONArray, String> {
        var token = storedToken ?: client.getChangesToken(ChangesTokenRequest(recordTypes, emptySet()))
        val records = JSONArray()
        val deleted = JSONArray()
        var pages = 0
        while (pages++ < 10) {
            val response = client.getChanges(token)
            if (response.changesTokenExpired) throw IllegalStateException("changes token expired")
            for (change in response.changes) {
                when (change) {
                    is UpsertionChange -> toContractRecord(change.record)?.let { records.put(it) }
                    is DeletionChange -> deleted.put(change.recordId)
                }
            }
            token = response.nextChangesToken
            if (!response.hasMore) break
        }
        return Triple(records, deleted, token)
    }

    private suspend fun readAll(): JSONArray {
        val end = Instant.now()
        val start = end.minus(30, ChronoUnit.DAYS)
        val range = TimeRangeFilter.between(start, end)
        val all = JSONArray()
        client.readRecords(ReadRecordsRequest(StepsRecord::class, range)).records.forEach { r ->
            all.put(record(r.metadata.id, "steps", r.startTime, r.endTime, r.count.toDouble(), "count"))
        }
        client.readRecords(ReadRecordsRequest(ActiveCaloriesBurnedRecord::class, range)).records.forEach { r ->
            all.put(record(r.metadata.id, "active_calories", r.startTime, r.endTime, r.energy.inKilocalories, "kcal"))
        }
        client.readRecords(ReadRecordsRequest(WeightRecord::class, range)).records.forEach { r ->
            all.put(record(r.metadata.id, "weight", r.time, r.time, r.weight.inKilograms, "kg"))
        }
        client.readRecords(ReadRecordsRequest(BodyFatRecord::class, range)).records.forEach { r ->
            all.put(record(r.metadata.id, "body_fat", r.time, r.time, r.percentage.value, "percent"))
        }
        return all
    }

    private fun toContractRecord(record: Record): JSONObject? = when (record) {
        is StepsRecord -> record(record.metadata.id, "steps", record.startTime, record.endTime, record.count.toDouble(), "count")
        is ActiveCaloriesBurnedRecord -> record(record.metadata.id, "active_calories", record.startTime, record.endTime, record.energy.inKilocalories, "kcal")
        is WeightRecord -> record(record.metadata.id, "weight", record.time, record.time, record.weight.inKilograms, "kg")
        is BodyFatRecord -> record(record.metadata.id, "body_fat", record.time, record.time, record.percentage.value, "percent")
        else -> null
    }

    private fun record(id: String, type: String, start: Instant, end: Instant, value: Double, unit: String): JSONObject =
        JSONObject()
            .put("record_id", id)
            .put("record_type", type)
            .put("start_time", start.toString())
            .put("end_time", end.toString())
            .put("value", value)
            .put("unit", unit)

    companion object {
        private const val PERMISSION_REQUEST = 41
        private const val PREFS = "fittrack_health_bridge"
        private const val KEY_CHANGES_TOKEN = "changes_token"
    }
}
