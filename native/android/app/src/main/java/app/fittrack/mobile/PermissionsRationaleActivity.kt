package app.fittrack.mobile

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.webkit.WebView

/**
 * Health Connect permission rationale. Since Android 14, Health Connect will not
 * grant health permissions to an app that does not handle
 * ACTION_VIEW_PERMISSION_USAGE / CATEGORY_HEALTH_PERMISSIONS (and, pre-14,
 * ACTION_SHOW_PERMISSIONS_RATIONALE): the permission request finishes instantly as
 * denied with no UI — found by physical-device smoke testing, where every in-shell
 * sync request auto-denied in ~100ms and the app never appeared in Health Connect's
 * app list. Per the platform docs this activity must display the same privacy policy
 * as the store listing, so it loads the deployed web privacy page.
 */
class PermissionsRationaleActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val webView = WebView(this).apply {
            settings.javaScriptEnabled = false
            setBackgroundColor(Color.WHITE)
            loadUrl("https://fitness-tracker-sepia-nine.vercel.app/privacy")
        }
        setContentView(webView)
    }
}
