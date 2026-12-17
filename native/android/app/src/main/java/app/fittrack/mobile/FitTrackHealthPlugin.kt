package app.fittrack.mobile

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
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
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.reflect.KClass

/**
 * In-shell Health Connect bridge: reads steps / active calories / weight / body fat
 * (the four types the FitTrack ingest contract accepts, in native units) and hands
 * them to the web layer, which uploads via the existing ingest endpoint.
 *
 * Steps and active calories are aggregated on-device per local day with Health
 * Connect's own `aggregate()` API (the same totals the Health Connect app shows,
 * already reconciled across data sources). Raw records arrive per-minute per
 * source â€” tens of thousands over 30 days â€” which would be too slow to upload and
 * would make one page of raw reads miss recent days. One stable record per day
 * (`fittrack-hc-steps-<date>`, `fittrack-hc-active-calories-<date>`) is tiny,
 * idempotent on replay, and updates today's total in place as steps accumulate.
 * Weight and body fat are rare point measurements and are read as raw records.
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
     * exists â€” a JS try/catch cannot recover from that. getApps() is safe either way.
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
                val zone = ZoneId.systemDefault()
                val today = LocalDate.now(zone)
                val firstDay = today.minusDays(29)
                val now = Instant.now()
                val records = JSONArray()

                // Steps + active calories: one aggregated record per local day.
                var day = firstDay
                while (!day.isAfter(today)) {
                    val dayStart = day.atStartOfDay(zone).toInstant()
                    val nextDayStart = day.plusDays(1).atStartOfDay(zone).toInstant()
                    val dayEnd = if (now.isBefore(nextDayStart)) now else nextDayStart
                    if (dayEnd.isAfter(dayStart)) {
                        val response = client.aggregate(
                            AggregateRequest(
                                metrics = setOf(
                                    StepsRecord.COUNT_TOTAL,
                                    ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL,
                                ),
                                timeRangeFilter = TimeRangeFilter.between(dayStart, dayEnd),
                            )
                        )
                        response[StepsRecord.COUNT_TOTAL]?.let { steps ->
                            records.put(
                                record(
                                    "fittrack-hc-steps-$day", "steps", dayStart, dayEnd,
                                    steps.toDouble(), "count",
                                )
                            )
                        }
                        response[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let { energy ->
                            records.put(
                                record(
                                    "fittrack-hc-active-calories-$day", "active_calories", dayStart, dayEnd,
                                    energy.inKilocalories, "kcal",
                                )
                            )
                        }
                    }
                    day = day.plusDays(1)
                }

                // Weight + body fat: instant point measurements, read raw (paginated).
                val range = TimeRangeFilter.between(firstDay.atStartOfDay(zone).toInstant(), now)
                readAllPages(WeightRecord::class, range) { r ->
                    records.put(record(r.metadata.id, "weight", r.time, r.time, r.weight.inKilograms, "kg"))
                }
                readAllPages(BodyFatRecord::class, range) { r ->
                    records.put(record(r.metadata.id, "body_fat", r.time, r.time, r.percentage.value, "percent"))
                }

                val ret = JSObject()
                // Put the JSONArray itself. JSArray.from(String) treats the JSON text as a
                // non-array Object and returns null, silently dropping every record from the
                // response â€” the "sync runs cleanly but never uploads steps" bug.
                ret.put("records", records)
                ret.put("deletedIds", JSONArray())
                ret.put("timezone", zone.id)
                // Kept for bridge-shape compatibility; aggregation re-reads every sync, so no
                // changes token is needed and the web layer skips confirmSynced on an empty token.
                ret.put("nextToken", "")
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

    private suspend fun <T : Record> readAllPages(
        type: KClass<T>,
        range: TimeRangeFilter,
        onRecord: (T) -> Unit,
    ) {
        var pageToken: String? = null
        var pages = 0
        do {
            val response = client.readRecords(
                ReadRecordsRequest(
                    recordType = type,
                    timeRangeFilter = range,
                    pageToken = pageToken,
                )
            )
            response.records.forEach(onRecord)
            pageToken = response.pageToken
            pages++
        } while (pageToken != null && pages < 100)
    }

    private fun record(id: String, type: String, start: Instant, end: Instant, value: Double, unit: String): JSONObject =
        JSONObject()
            .put("record_id", id)
            .put("record_type", type)
            .put("start_time", start.toString())
            .put("end_time", end.toString())
            .put("value", value)
            .put("unit", unit)
}
