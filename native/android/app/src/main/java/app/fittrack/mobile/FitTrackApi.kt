package app.fittrack.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * Minimal client for the two backend endpoints the background worker needs: rotating the token
 * pair (`POST /auth/refresh`) and the Health Connect ingest batch
 * (`POST /health/devices/{id}/records`). Ownership comes only from the Bearer token; the ingest
 * body never carries a user id.
 */
class FitTrackApi(baseUrl: String) {

    private val base = baseUrl.trimEnd('/')

    private val http = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        // The backend sleeps on its free tier and can take ~30s to cold-start; a read timeout
        // under that would turn every first sync after a quiet night into a retry.
        .readTimeout(90, TimeUnit.SECONDS)
        .callTimeout(120, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json".toMediaType()

    class ApiException(val status: Int, message: String) : IOException(message)

    data class Tokens(val accessToken: String, val refreshToken: String)

    /** Rotates the refresh token; returns the new pair (the backend revokes the old one). */
    fun refresh(refreshToken: String): Tokens {
        val body = JSONObject().put("refreshToken", refreshToken).toString()
        val json = JSONObject(post("/auth/refresh", body, token = null))
        // The backend serialises auth payloads in snake_case (access_token).
        val access = json.optString("access_token").ifBlank { json.optString("accessToken") }
        if (access.isBlank()) throw IOException("refresh response carried no access token")
        val nextRefresh = json.optString("refresh_token").ifBlank { json.optString("refreshToken") }
            .ifBlank { refreshToken }
        return Tokens(access, nextRefresh)
    }

    fun postRecords(accessToken: String, deviceId: String, records: JSONArray, timezone: String) {
        val body = JSONObject()
            .put("records", records)
            .put("deleted_record_ids", JSONArray())
            // Aggregated daily totals are always a full re-read of the granted window.
            .put("permission_status", "granted")
            .put("timezone", timezone)
            .toString()
        post("/health/devices/$deviceId/records", body, accessToken)
    }

    private fun post(path: String, body: String, token: String?): String {
        val builder = Request.Builder()
            .url(base + path)
            .post(body.toRequestBody(jsonMedia))
        if (token != null) builder.header("Authorization", "Bearer $token")
        http.newCall(builder.build()).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw ApiException(response.code, "HTTP ${response.code}: $text")
            }
            return text
        }
    }
}
