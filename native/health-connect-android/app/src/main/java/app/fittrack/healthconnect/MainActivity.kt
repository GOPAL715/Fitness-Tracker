package app.fittrack.healthconnect

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.health.connect.client.HealthConnectClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.ZoneId

/**
 * FitTrack Health Connect companion: pairs this phone with a FitTrack account and
 * uploads the last 30 days of steps / active calories / weight / body fat to the
 * server ingest endpoint. Deliberately plain (no Compose): a settings form, a
 * permission button, a register button and a sync button.
 *
 * Auth: paste a refresh token from a signed-in FitTrack session once; the companion
 * keeps the short-lived access token it mints from it and stores both on-device only.
 * Never guards health data behind anything else — the refresh token IS the credential,
 * so treat this app like a signed-in session.
 */
class MainActivity : Activity() {

    private lateinit var prefs: android.content.SharedPreferences
    private lateinit var baseUrlField: EditText
    private lateinit var refreshField: EditText
    private lateinit var statusView: TextView
    private lateinit var client: HealthConnectClient

    private val scope = CoroutineScope(Dispatchers.IO)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = getSharedPreferences("fittrack_sync", Context.MODE_PRIVATE)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 48, 48, 48)
        }
        fun field(hint: String, password: Boolean = false) = EditText(this).apply {
            this.hint = hint
            if (password) inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        baseUrlField = field("Backend URL, e.g. https://…onrender.com/api/v1").apply {
            setText(prefs.getString("base_url", ""))
        }
        refreshField = field("Refresh token (from a signed-in session)", password = true).apply {
            setText(prefs.getString("refresh_token", ""))
        }
        statusView = TextView(this).apply { text = "Status: not synced yet" }

        root.addView(TextView(this).apply { text = "FitTrack Sync"; textSize = 22f })
        root.addView(baseUrlField)
        root.addView(refreshField)
        root.addView(Button(this).apply {
            text = "Grant Health Connect permission"
            setOnClickListener { requestPermissions() }
        })
        root.addView(Button(this).apply {
            text = "Save, set timezone & register device"
            setOnClickListener { registerDevice() }
        })
        root.addView(Button(this).apply {
            text = "Sync now"
            setOnClickListener { syncNow() }
        })
        root.addView(statusView)
        setContentView(root)

        if (HealthConnectClient.getSdkStatus(this) == HealthConnectClient.SDK_AVAILABLE) {
            client = HealthConnectClient.getOrCreate(this)
        } else {
            setStatus("Health Connect is not available on this device.")
        }
    }

    private fun setStatus(text: String) {
        runOnUiThread { statusView.text = "Status: $text" }
    }

    private fun saveSettings() {
        prefs.edit()
            .putString("base_url", baseUrlField.text.toString().trim())
            .putString("refresh_token", refreshField.text.toString().trim())
            .apply()
    }

    /** A usable access token: the stored one, refreshed from the refresh token on 401. */
    private fun accessToken(api: FitTrackApi): String {
        prefs.getString("access_token", null)?.let { return it }
        val fresh = api.refreshAccessToken(refreshField.text.toString().trim())
        prefs.edit().putString("access_token", fresh).apply()
        return fresh
    }

    private fun requestPermissions() {
        if (!::client.isInitialized) return setStatus("Health Connect unavailable on this device.")
        val intent = client.permissionController.createRequestPermissionIntent(HealthConnectSync.PERMISSIONS)
        @Suppress("DEPRECATION")
        startActivityForResult(intent, REQUEST_PERMISSIONS)
    }

    @Deprecated("Classic result API kept so the companion needs no ActivityX dependency.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_PERMISSIONS) {
            scope.launch {
                val granted = client.permissionController.getGrantedPermissions()
                val missing = HealthConnectSync.PERMISSIONS - granted
                withContext(Dispatchers.Main) {
                    setStatus(
                        if (missing.isEmpty()) "permissions granted"
                        else "${missing.size} permission(s) not granted — sync will miss those types",
                    )
                }
            }
        }
    }

    private fun registerDevice() {
        saveSettings()
        val api = FitTrackApi(baseUrlField.text.toString().trim())
        scope.launch {
            try {
                val token = accessToken(api)
                api.setTimezone(token, ZoneId.systemDefault().id)
                val deviceId = api.registerDevice(token, this@MainActivity)
                prefs.edit().putString("device_id", deviceId).apply()
                withContext(Dispatchers.Main) { setStatus("device registered: $deviceId") }
            } catch (e: Exception) {
                withContext(Dispatchers.Main) { setStatus("register failed: ${e.message}") }
            }
        }
    }

    private fun syncNow() {
        saveSettings()
        if (!::client.isInitialized) return setStatus("Health Connect unavailable on this device.")
        val deviceId = prefs.getString("device_id", null)
            ?: return setStatus("register the device first")
        val api = FitTrackApi(baseUrlField.text.toString().trim())
        scope.launch {
            try {
                val granted = client.permissionController.getGrantedPermissions()
                val missing = HealthConnectSync.PERMISSIONS - granted
                if (missing.isNotEmpty()) {
                    withContext(Dispatchers.Main) {
                        setStatus("grant all Health Connect permissions first (${missing.size} missing)")
                    }
                    return@launch
                }
                var token = accessToken(api)
                val all = HealthConnectSync.readAll(client)
                var sent = 0
                for (chunk in HealthConnectSync.chunked(all)) {
                    try {
                        api.postBatch(token, deviceId, chunk, ZoneId.systemDefault().id)
                    } catch (e: FitTrackApi.ApiException) {
                        if (e.status != 401) throw e
                        // Access token expired: drop it, mint a fresh one, retry this chunk once.
                        prefs.edit().remove("access_token").apply()
                        token = accessToken(api)
                        api.postBatch(token, deviceId, chunk, ZoneId.systemDefault().id)
                    }
                    sent += chunk.length()
                }
                withContext(Dispatchers.Main) { setStatus("synced $sent record(s)") }
            } catch (e: Exception) {
                withContext(Dispatchers.Main) { setStatus("sync failed: ${e.message}") }
            }
        }
    }

    private companion object {
        const val REQUEST_PERMISSIONS = 1
    }
}
