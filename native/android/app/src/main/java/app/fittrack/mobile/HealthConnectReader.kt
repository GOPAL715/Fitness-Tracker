package app.fittrack.mobile

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import kotlin.reflect.KClass

/**
 * Reads the four ingest record types from Health Connect in the shape the FitTrack ingest
 * endpoint accepts. Shared by the in-app bridge (manual sync) and the background worker so both
 * always upload exactly the same records.
 *
 * Steps and active calories are aggregated on-device per local day with Health Connect's own
 * `aggregate()` API (the same totals the Health Connect app shows, already reconciled across data
 * sources). One stable record per day (`fittrack-hc-steps-<date>`,
 * `fittrack-hc-active-calories-<date>`) is tiny, idempotent on replay, and updates today's total
 * in place as steps accumulate. Weight and body fat are rare point measurements and stay raw
 * instant records with stable Health Connect ids.
 */
object HealthConnectReader {

    val PERMISSIONS: Set<String> = setOf(
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class),
        HealthPermission.getReadPermission(WeightRecord::class),
        HealthPermission.getReadPermission(BodyFatRecord::class),
    )

    class ReadResult(val records: JSONArray, val timezone: String)

    /**
     * Live totals for the current local day only. One `aggregate()` call, no upload: cheap enough
     * for the open Today screen to poll every few seconds so steps tick up while the user walks.
     * Null values mean Health Connect returned no total for that metric (not zero).
     */
    class TodayResult(
        val steps: Double?,
        val activeCalories: Double?,
        val date: String,
        val timezone: String,
    )

    suspend fun readToday(
        client: HealthConnectClient,
        zone: ZoneId = ZoneId.systemDefault(),
        now: Instant = Instant.now(),
    ): TodayResult {
        val today = now.atZone(zone).toLocalDate()
        val dayStart = today.atStartOfDay(zone).toInstant()
        val response = if (now.isAfter(dayStart)) {
            client.aggregate(
                AggregateRequest(
                    metrics = setOf(
                        StepsRecord.COUNT_TOTAL,
                        ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL,
                    ),
                    timeRangeFilter = TimeRangeFilter.between(dayStart, now),
                )
            )
        } else {
            null
        }
        return TodayResult(
            steps = response?.get(StepsRecord.COUNT_TOTAL)?.toDouble(),
            activeCalories = response?.get(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)?.inKilocalories,
            date = today.toString(),
            timezone = zone.id,
        )
    }

    suspend fun hasAllPermissions(client: HealthConnectClient): Boolean =
        client.permissionController.getGrantedPermissions().containsAll(PERMISSIONS)

    /** One aggregated record per local day for the trailing 30 days, plus raw weight/body fat. */
    suspend fun readLast30Days(
        client: HealthConnectClient,
        zone: ZoneId = ZoneId.systemDefault(),
        now: Instant = Instant.now(),
    ): ReadResult {
        val today = now.atZone(zone).toLocalDate()
        val firstDay = today.minusDays(29)
        val records = JSONArray()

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

        val range = TimeRangeFilter.between(firstDay.atStartOfDay(zone).toInstant(), now)
        readAllPages(client, WeightRecord::class, range) { r ->
            records.put(record(r.metadata.id, "weight", r.time, r.time, r.weight.inKilograms, "kg"))
        }
        readAllPages(client, BodyFatRecord::class, range) { r ->
            records.put(record(r.metadata.id, "body_fat", r.time, r.time, r.percentage.value, "percent"))
        }

        return ReadResult(records, zone.id)
    }

    private suspend fun <T : Record> readAllPages(
        client: HealthConnectClient,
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
