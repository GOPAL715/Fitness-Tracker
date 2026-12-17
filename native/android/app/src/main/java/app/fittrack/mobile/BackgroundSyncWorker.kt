package app.fittrack.mobile

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Automatic Health Connect sync inside the app shell.
 *
 * A unique periodic job runs about once an hour (WorkManager's floor is 15 minutes; the OS may
 * defer runs under Doze/battery savers — that is expected, the next pass re-reads the full 30-day
 * window so nothing is missed) and a one-time job fires right after background sync is armed.
 * Every pass needs network and uploads the same idempotent per-day records as the manual button.
 */
class BackgroundSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        return when (val outcome = BackgroundSyncEngine.sync(applicationContext)) {
            is BackgroundSyncEngine.Outcome.Synced,
            is BackgroundSyncEngine.Outcome.Skipped -> Result.success()
            is BackgroundSyncEngine.Outcome.Retry ->
                // Bounded retries: after a few attempts wait for the next periodic run instead
                // of burning battery against a backend that is down.
                if (runAttemptCount < MAX_RETRIES) Result.retry() else Result.success()
        }
    }

    companion object {
        const val PERIODIC_WORK_NAME = "fittrack-health-background-sync"
        private const val ONE_TIME_WORK_NAME = "fittrack-health-background-sync-now"
        private const val PERIOD_HOURS = 1L
        private const val MAX_RETRIES = 4

        private fun connected(): Constraints =
            Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        /** Arms (or refreshes) the periodic job and asks for one immediate pass. */
        fun schedule(context: Context) {
            val workManager = WorkManager.getInstance(context)
            val periodic = PeriodicWorkRequestBuilder<BackgroundSyncWorker>(PERIOD_HOURS, TimeUnit.HOURS)
                .setConstraints(connected())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            workManager.enqueueUniquePeriodicWork(
                PERIODIC_WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                periodic,
            )
            val now = OneTimeWorkRequestBuilder<BackgroundSyncWorker>()
                .setConstraints(connected())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            workManager.enqueueUniqueWork(ONE_TIME_WORK_NAME, ExistingWorkPolicy.KEEP, now)
        }

        fun cancel(context: Context) {
            val workManager = WorkManager.getInstance(context)
            workManager.cancelUniqueWork(PERIODIC_WORK_NAME)
            workManager.cancelUniqueWork(ONE_TIME_WORK_NAME)
        }
    }
}
