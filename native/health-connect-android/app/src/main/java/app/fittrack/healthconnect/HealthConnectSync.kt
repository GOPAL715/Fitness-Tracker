package app.fittrack.healthconnect

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatPercentageRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * Reads the four supported Health Connect record types and maps them onto the
 * FitTrack ingest contract (see FitTrackApi). Values are sent in Health Connect
 * native units exactly as read — the server converts once:
 * steps=count, active_calories=kcal, weight=kg, body_fat=percent.
 *
 * This v1 sync uses a trailing time-range read (30 days, the server's accepted
 * window) and relies on server-side upsert by record id for idempotency, so
 * re-running it is safe. It does not yet use the Health Connect changes API for
 * deletions; deleted-record reconciliation is a follow-up (see README).
 */
object HealthConnectSync {

    val PERMISSIONS: Set<String> = setOf(
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class),
        HealthPermission.getReadPermission(WeightRecord::class),
        HealthPermission.getReadPermission(BodyFatPercentageRecord::class),
    )

    private const val MAX_PER_BATCH = 450

    suspend fun readAll(client: HealthConnectClient, days: Long = 30): JSONArray {
        val end = Instant.now()
        val start = end.minus(days, ChronoUnit.DAYS)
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
        client.readRecords(ReadRecordsRequest(BodyFatPercentageRecord::class, range)).records.forEach { r ->
            all.put(record(r.metadata.id, "body_fat", r.time, r.time, r.percentage.value, "percent"))
        }
        return all
    }

    /** Splits a full read into ingest-sized batches (server limit: 500 per request). */
    fun chunked(all: JSONArray): List<JSONArray> {
        val chunks = mutableListOf<JSONArray>()
        var current = JSONArray()
        for (i in 0 until all.length()) {
            if (current.length() >= MAX_PER_BATCH) {
                chunks += current
                current = JSONArray()
            }
            current.put(all.getJSONObject(i))
        }
        if (current.length() > 0) chunks += current
        return chunks
    }

    private fun record(
        id: String,
        type: String,
        start: Instant,
        end: Instant,
        value: Double,
        unit: String,
    ): JSONObject = JSONObject()
        .put("record_id", id)
        .put("record_type", type)
        .put("start_time", start.toString())
        .put("end_time", end.toString())
        .put("value", value)
        .put("unit", unit)
}
