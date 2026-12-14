package app.fittrack.healthconnect

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.changes.DeletedRecord
import androidx.health.connect.client.changes.UpsertedRecord
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatPercentageRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.ChangeTokenRequest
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
 * Two read strategies:
 *  - [readAll]: trailing 30-day window (the server's accepted window); first sync
 *    or recovery when no changes token is stored. Server upsert by record id makes
 *    it idempotent.
 *  - [readChanges]: the Health Connect changes API. Given the token stored from the
 *    previous sync it returns only upserts plus the ids Health Connect reports as
 *    deleted, which ride along in `deleted_record_ids` so the server reconciles
 *    corrections/deletions instead of drifting. If the token is rejected, callers
 *    fall back to [readAll] and mint a fresh token.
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

    /** One changes-API page: upserts to send, deleted ids to reconcile, and the next token. */
    data class ChangesResult(
        val records: JSONArray,
        val deletedIds: JSONArray,
        val nextToken: String,
    )

    private val RECORD_TYPES: Set<kotlin.reflect.KClass<out Record>> = setOf(
        StepsRecord::class,
        ActiveCaloriesBurnedRecord::class,
        WeightRecord::class,
        BodyFatPercentageRecord::class,
    )

    /**
     * Reads everything changed since [storedToken] (minting a fresh token over the
     * trailing window when null). Throws if Health Connect rejects the token; the
     * caller then falls back to [readAll] and stores the fresh token from a retry here.
     */
    suspend fun readChanges(client: HealthConnectClient, storedToken: String?): ChangesResult {
        val range = TimeRangeFilter.after(Instant.now().minus(30, ChronoUnit.DAYS))
        val token = storedToken ?: client.getChangesToken(ChangeTokenRequest(RECORD_TYPES, range))
        val response = client.getChanges(token)
        val records = JSONArray()
        val deleted = JSONArray()
        for (change in response.changes) {
            when (change) {
                is UpsertedRecord -> toContractRecord(change.record)?.let { records.put(it) }
                is DeletedRecord -> deleted.put(change.recordId)
            }
        }
        return ChangesResult(records, deleted, response.nextChangesToken)
    }

    private fun toContractRecord(record: Record): JSONObject? = when (record) {
        is StepsRecord -> record(
            record.metadata.id, "steps", record.startTime, record.endTime, record.count.toDouble(), "count",
        )
        is ActiveCaloriesBurnedRecord -> record(
            record.metadata.id, "active_calories", record.startTime, record.endTime,
            record.energy.inKilocalories, "kcal",
        )
        is WeightRecord -> record(
            record.metadata.id, "weight", record.time, record.time, record.weight.inKilograms, "kg",
        )
        is BodyFatPercentageRecord -> record(
            record.metadata.id, "body_fat", record.time, record.time, record.percentage.value, "percent",
        )
        else -> null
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
