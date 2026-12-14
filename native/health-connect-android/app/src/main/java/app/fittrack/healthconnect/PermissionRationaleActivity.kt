package app.fittrack.healthconnect

import android.app.Activity
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The screen Health Connect shows/returns to when this app requests permissions.
 * It explains, in plain words, what the companion reads and where it goes: the last
 * 30 days of steps, active calories, weight and body fat are uploaded to the user's
 * own FitTrack server over HTTPS. Nothing is read before permission is granted.
 */
class PermissionRationaleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 48, 48, 48)
        }
        root.addView(TextView(this).apply {
            text = "FitTrack Sync reads your steps, active calories, weight and body fat " +
                "from Health Connect and uploads the last 30 days to your FitTrack server " +
                "so your dashboard stays up to date. You can revoke access in Health Connect " +
                "settings at any time."
            textSize = 16f
        })
        root.addView(Button(this).apply {
            text = "Continue"
            setOnClickListener { finish() }
        })
        setContentView(root)
    }
}
