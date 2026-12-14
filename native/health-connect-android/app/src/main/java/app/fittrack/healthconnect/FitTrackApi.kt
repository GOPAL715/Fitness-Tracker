package app.fittrack.healthconnect

import android.content.Context
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * Minimal client for the FitTrack backend endpoints the companion needs:
 * token refresh, device registration, timezone, and the Health Connect ingest batch.
 *
 * The ingest contract is `POST /api/v1/health/devices/{id}/records` with a
 * snake_case JSON body: `{records:[{record_id, record_type, start_time, end_time,
 * value, unit}], deleted_record_ids, changes_token, permission_status, timezone}`.
 * Ownership comes only from the Bearer token; the body never carries a user id or
 * provider (the server takes both from the token and the registered device).
 */
class FitTrackApi(private val baseUrl: String) {

    private val http = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json".toMediaType()

    class ApiException(val status: Int, message: String) : IOException(message)

    fun refreshAccessToken(refreshToken: String): String {
        val body = JSONObject().put("refreshToken", refreshToken).toString()
        val response = post("/auth/refresh", body, token = null)
        val json = JSONObject(response)
        // The backend serialises auth payloads in snake_case (access_token).
        val access = json.optString("access_token").ifBlank { json.optString("accessToken") }
        require(access.isNotBlank()) { "refresh response carried no access token" }
        return access
    }

    fun setTimezone(accessToken: String, timezone: String) {
        val body = JSONObject().put("timezone", timezone).toString()
        post("/health/timezone", body, accessToken)
    }

    /** Registers (or re-attaches to) this phone as a health-connect device. Returns its id. */
    fun registerDevice(accessToken: String, context: Context): String {
        val stableId = Settings.Secure.getString(
            context.contentResolver, Settings.Secure.ANDROID_ID,
        ) ?: "android-phone"
        val body = JSONObject()
            .put("device_name", "Android Health Connect")
            .put("provider", "health-connect")
            .put("device_type", "phone")
            .put("external_device_id", "android-$stableId")
            .toString()
        val json = JSONObject(post("/health/devices", body, accessToken))
        return json.getString("id")
    }

    fun postBatch(
        accessToken: String,
        deviceId: String,
        records: JSONArray,
        timezone: String,
        deletedIds: JSONArray = JSONArray(),
    ): String {
        val body = JSONObject()
            .put("records", records)
            .put("deleted_record_ids", deletedIds)
            .put("permission_status", "granted")
            .put("timezone", timezone)
            .toString()
        return post("/health/devices/$deviceId/records", body, accessToken)
    }

    private fun post(path: String, body: String, token: String?): String {
        val builder = Request.Builder()
            .url(baseUrl.trimEnd('/') + path)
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
