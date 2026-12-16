package app.fittrack.healthconnect

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import org.json.JSONArray
import java.time.ZoneId

/**
 * The sync itself, shared by the manual button and the WorkManager periodic worker:
 * ensure an access token (refreshing from the stored refresh token, and once more on a
 * 401), prefer the Health Connect changes API when a token is stored, otherwise fall
 * back to the 30-day window read, upload in ≤450-record batches (deletions ride the
 * first batch), and persist the next changes token only after every batch succeeded —
 * so a half-finished sync replays the same changes next time instead of skipping them.
 */
object SyncEngine {

    sealed interface Outcome {
        data class Synced(val records: Int, val deleted: Int, val viaChanges: Boolean) : Outcome
        data class Failed(val message: String) : Outcome
    }

    suspend fun sync(context: Context): Outcome {
        val prefs = context.getSharedPreferences("fittrack_sync", Context.MODE_PRIVATE)
        val baseUrl = prefs.getString("base_url", null)?.takeIf { it.isNotBlank() }
            ?: return Outcome.Failed("set the backend URL first")
        val refreshToken = prefs.getString("refresh_token", null)?.takeIf { it.isNotBlank() }
            ?: return Outcome.Failed("paste a refresh token first")
        val deviceId = prefs.getString("device_id", null)?.takeIf { it.isNotBlank() }
            ?: return Outcome.Failed("register the device first")
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
            return Outcome.Failed("Health Connect is not available on this device")
        }
        val client = HealthConnectClient.getOrCreate(context)
        val granted = client.permissionController.getGrantedPermissions()
        if (HealthConnectSync.PERMISSIONS.any { it !in granted }) {
            return Outcome.Failed("grant all Health Connect permissions first")
        }
        val api = FitTrackApi(baseUrl)
        fun accessToken(): String {
            prefs.getString("access_token", null)?.let { return it }
            val fresh = api.refreshAccessToken(refreshToken)
            prefs.edit().putString("access_token", fresh).apply()
            return fresh
        }
        fun post(token: String, records: JSONArray, deleted: JSONArray) {
            try {
                api.postBatch(token, deviceId, records, ZoneId.systemDefault().id, deleted)
            } catch (e: FitTrackApi.ApiException) {
                if (e.status != 401) throw e
                prefs.edit().remove("access_token").apply()
                api.postBatch(accessToken(), deviceId, records, ZoneId.systemDefault().id, deleted)
            }
        }
        return try {
            val storedToken = prefs.getString("changes_token", null)
            val (records, deleted, nextToken, viaChanges) = try {
                if (storedToken == null) {
                    // First sync: mint the changes token BEFORE the backfill read so
                    // records landing during the read arrive via the next delta call.
                    // (readChanges(null) would mint and immediately read — always empty.)
                    val freshToken = client.getChangesToken(
                        androidx.health.connect.client.request.ChangesTokenRequest(
                            HealthConnectSync.RECORD_TYPES, emptySet()))
                    Quad(HealthConnectSync.readAll(client), JSONArray(), freshToken, false)
                } else {
                    val changes = HealthConnectSync.readChanges(client, storedToken)
                    Quad(changes.records, changes.deletedIds, changes.nextToken, true)
                }
            } catch (e: Exception) {
                // Stale/rejected token (e.g. Health Connect was cleared): full window
                // re-read is idempotent, then a fresh token is minted for next time.
                val fresh = HealthConnectSync.readChanges(client, null)
                Quad(HealthConnectSync.readAll(client), JSONArray(), fresh.nextToken, false)
            }
            var sent = 0
            var first = true
            for (chunk in HealthConnectSync.chunked(records)) {
                post(accessToken(), chunk, if (first) deleted else JSONArray())
                first = false
                sent += chunk.length()
            }
            if (first && deleted.length() > 0) {
                post(accessToken(), JSONArray(), deleted)
            }
            prefs.edit().putString("changes_token", nextToken).apply()
            Outcome.Synced(sent, deleted.length(), viaChanges)
        } catch (e: Exception) {
            Outcome.Failed(e.message ?: e.javaClass.simpleName)
        }
    }

    private data class Quad(val a: JSONArray, val b: JSONArray, val c: String, val d: Boolean)
}
