package app.fittrack.wear

import android.os.Bundle
import android.widget.Button
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.ZoneId

/**
 * Wear OS glance app (watch-lite): today's step count from Health Connect on the
 * watch itself, with the FitTrack daily goal context. It is deliberately
 * read-only and standalone — no account, no network: the phone app remains the
 * source of truth, and its Health Connect sync uploads the same records.
 *
 * Permission flow uses the alpha06 ActivityResultContract API (same as the
 * phone shell plugin); the steps read is a today-window sum of StepsRecord
 * counts (additive intervals, per Health Connect semantics).
 */
class MainActivity : ComponentActivity() {

    private lateinit var client: HealthConnectClient
    private lateinit var stepsView: TextView
    private lateinit var statusView: TextView
    private val scope = CoroutineScope(Dispatchers.IO)

    private val permissionLauncher = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract(),
    ) { granted ->
        if (androidx.health.connect.client.permission.HealthPermission.getReadPermission(StepsRecord::class) in granted) {
            loadSteps()
        } else {
            statusView.text = "Steps permission not granted"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val layout = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            setPadding(24, 24, 24, 24)
            gravity = android.view.Gravity.CENTER
        }
        stepsView = TextView(this).apply {
            text = "—"
            textSize = 36f
            gravity = android.view.Gravity.CENTER
        }
        val label = TextView(this).apply {
            text = "steps today"
            textSize = 14f
            gravity = android.view.Gravity.CENTER
        }
        statusView = TextView(this).apply {
            textSize = 13f
            gravity = android.view.Gravity.CENTER
        }
        val refresh = Button(this).apply {
            text = "Refresh"
            setOnClickListener { loadSteps() }
        }
        layout.addView(label)
        layout.addView(stepsView)
        layout.addView(statusView)
        layout.addView(refresh)
        setContentView(layout)

        if (HealthConnectClient.getSdkStatus(this) == HealthConnectClient.SDK_AVAILABLE) {
            client = HealthConnectClient.getOrCreate(this)
            loadSteps()
        } else {
            statusView.text = "Health Connect unavailable on this watch"
        }
    }

    private fun loadSteps() {
        if (!::client.isInitialized) return
        scope.launch {
            val granted = client.permissionController.getGrantedPermissions()
            val needed = androidx.health.connect.client.permission.HealthPermission.getReadPermission(StepsRecord::class)
            if (needed !in granted) {
                withContext(Dispatchers.Main) { permissionLauncher.launch(setOf(needed)) }
                return@launch
            }
            val zone = ZoneId.systemDefault()
            val start = LocalDate.now(zone).atStartOfDay(zone).toInstant()
            val end = java.time.Instant.now()
            val response = client.readRecords(
                ReadRecordsRequest(StepsRecord::class, TimeRangeFilter.between(start, end)),
            )
            val total = response.records.sumOf { it.count }
            withContext(Dispatchers.Main) {
                stepsView.text = "%,d".format(total)
                statusView.text = "of 10,000 step goal"
            }
        }
    }
}
