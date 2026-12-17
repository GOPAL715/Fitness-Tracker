package app.fittrack.mobile

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.io.IOException

/**
 * One background sync pass and the shell's token broker.
 *
 * The backend rotates refresh tokens and revokes the whole family when an already-used token is
 * presented again. Two writers exist inside the process — the periodic worker and the web layer
 * (through the `refreshAuth` bridge method) — so rotation happens only inside [refreshTokens],
 * under a process-wide lock, and always against the pair stored in [BackgroundSyncStore]. The web
 * layer adopts the rotated pair from the same store instead of keeping its own refresh chain.
 */
object BackgroundSyncEngine {

    private const val MAX_PER_BATCH = 450
    private val tokenLock = Any()

    sealed interface Outcome {
        data class Synced(val sent: Int) : Outcome
        /** Nothing to do right now (signed out, permissions missing, ...); do not retry. */
        data class Skipped(val reason: String) : Outcome
        /** Transient failure (network, server cold start); WorkManager should retry with backoff. */
        data class Retry(val reason: String) : Outcome
    }

    data class RefreshResult(
        val ok: Boolean,
        val accessToken: String? = null,
        val refreshToken: String? = null,
        /** True when retrying cannot help (no stored refresh token, or the server rejected it). */
        val permanent: Boolean = false,
    )

    /**
     * Rotates the stored refresh token and persists the new pair. Synchronised so the worker and
     * the in-app bridge can never present the same refresh token twice.
     */
    fun refreshTokens(context: Context): RefreshResult = synchronized(tokenLock) {
        val store = BackgroundSyncStore(context)
        val refresh = store.refreshToken ?: return RefreshResult(ok = false, permanent = true)
        val baseUrl = store.baseUrl ?: return RefreshResult(ok = false, permanent = true)
        try {
            val tokens = FitTrackApi(baseUrl).refresh(refresh)
            store.saveTokens(tokens.accessToken, tokens.refreshToken)
            RefreshResult(ok = true, accessToken = tokens.accessToken, refreshToken = tokens.refreshToken)
        } catch (e: FitTrackApi.ApiException) {
            if (e.status == 400 || e.status == 401 || e.status == 403) {
                // The token family is dead (expired, revoked, or reuse was detected). A retry
                // with the same token can only fail again; the user has to sign in once more.
                store.clearTokens()
                RefreshResult(ok = false, permanent = true)
            } else {
                RefreshResult(ok = false, permanent = false)
            }
        } catch (e: IOException) {
            RefreshResult(ok = false, permanent = false)
        }
    }

    /** Re-reads the trailing 30 days, aggregates per day on-device, uploads in <=450-record batches. */
    suspend fun sync(context: Context): Outcome = withContext(Dispatchers.IO) {
        val store = BackgroundSyncStore(context)
        if (!store.enabled) return@withContext Outcome.Skipped("disabled")
        if (!store.hasCredentials) return@withContext Outcome.Skipped("signed out")
        val baseUrl = store.baseUrl ?: return@withContext Outcome.Skipped("no base url")
        val deviceId = store.deviceId ?: return@withContext Outcome.Skipped("no device")
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
            return@withContext Outcome.Skipped("health connect unavailable")
        }
        val client = HealthConnectClient.getOrCreate(context)
        if (!HealthConnectReader.hasAllPermissions(client)) {
            return@withContext Outcome.Skipped("permission not granted")
        }

        val read = try {
            HealthConnectReader.readLast30Days(client)
        } catch (e: Exception) {
            return@withContext Outcome.Retry("read failed: ${e.message ?: e.javaClass.simpleName}")
        }

        val api = FitTrackApi(baseUrl)
        val records = read.records
        var sent = 0
        try {
            var index = 0
            while (index < records.length()) {
                val end = minOf(index + MAX_PER_BATCH, records.length())
                val chunk = JSONArray()
                for (i in index until end) chunk.put(records.get(i))
                val token = store.accessToken ?: run {
                    // No usable access token stored (e.g. cleared after a 401): rotate first.
                    val refreshed = refreshTokens(context)
                    val fresh = refreshed.accessToken
                    if (!refreshed.ok || fresh.isNullOrBlank()) {
                        return@withContext if (refreshed.permanent) {
                            Outcome.Skipped("signed out")
                        } else {
                            Outcome.Retry("token refresh failed")
                        }
                    }
                    fresh
                }
                try {
                    api.postRecords(token, deviceId, chunk, read.timezone)
                } catch (e: FitTrackApi.ApiException) {
                    if (e.status != 401) throw e
                    // The 15-minute access token aged out; rotate through the single broker and retry once.
                    val refreshed = refreshTokens(context)
                    val fresh = refreshed.accessToken
                    if (!refreshed.ok || fresh.isNullOrBlank()) {
                        return@withContext if (refreshed.permanent) {
                            Outcome.Skipped("session expired")
                        } else {
                            Outcome.Retry("token refresh failed")
                        }
                    }
                    api.postRecords(fresh, deviceId, chunk, read.timezone)
                }
                sent += chunk.length()
                index = end
            }
            store.recordSyncSuccess(sent)
            Outcome.Synced(sent)
        } catch (e: FitTrackApi.ApiException) {
            store.recordSyncFailure("HTTP ${e.status}")
            if (e.status >= 500 || e.status == 429) Outcome.Retry("HTTP ${e.status}") else Outcome.Skipped("HTTP ${e.status}")
        } catch (e: IOException) {
            store.recordSyncFailure("network")
            Outcome.Retry("network: ${e.message ?: "unreachable"}")
        }
    }
}
