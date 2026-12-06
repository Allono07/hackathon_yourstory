package com.example.resident_app

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat

class AlertService : Service() {
    private var alertPlayer: SpokenAlertPlayer? = null
    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private val stopServiceRunnable = Runnable {
        stopSelf()
    }

    companion object {
        const val CHANNEL_ID = "TruckAlertChannel"
        const val NOTIFICATION_ID = 1001
        const val ALERT_DURATION = 3 * 60 * 1000L // 3 minutes in milliseconds
        
        fun stopService(context: Context) {
            val intent = Intent(context, AlertService::class.java)
            context.stopService(intent)
        }
    }

    override fun onCreate() {
        super.onCreate()
        Log.d("AlertService", "📝 AlertService.onCreate() called")
        // Note: Notification channels are created in Application.onCreate()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Log.d("AlertService", "========================================")
        Log.d("AlertService", "⚡ AlertService.onStartCommand() called")
        Log.d("AlertService", "========================================")
        
        // Acquire wake lock to ensure service runs even when screen is off
        acquireWakeLock()
        
        // Create notification
        val notification = createNotification()
        
        // Start foreground service
        startForeground(NOTIFICATION_ID, notification)
        Log.d("AlertService", "✅ Foreground service started with notification")
        
        // Start playing sound
        val spokenText = SpokenAlertPlayer.resolveSpokenText(
            spokenText = intent?.getStringExtra("spokenText"),
            body = intent?.getStringExtra("body"),
            street = intent?.getStringExtra("street"),
            distanceMeters = intent?.getStringExtra("distanceMeters"),
            vehicleNumber = intent?.getStringExtra("vehicleNumber"),
        )
        startAlertSound(spokenText)
        
        // Schedule service to stop after 3 minutes
        handler.removeCallbacks(stopServiceRunnable)
        handler.postDelayed(stopServiceRunnable, ALERT_DURATION)
        Log.d("AlertService", "⏰ Auto-stop scheduled for 3 minutes")
        
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? {
        return null
    }

    override fun onDestroy() {
        super.onDestroy()
        Log.d("AlertService", "🛑 Service destroying...")
        stopAlertSound()
        handler.removeCallbacks(stopServiceRunnable)
        releaseWakeLock()
    }

    private fun acquireWakeLock() {
        try {
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "ResidentApp::AlertServiceWakeLock"
            ).apply {
                acquire(10 * 60 * 1000L) // 10 minutes max (longer than alert duration)
            }
            Log.d("AlertService", "✅ WakeLock acquired")
        } catch (e: Exception) {
            Log.e("AlertService", "❌ Error acquiring WakeLock", e)
        }
    }
    
    private fun releaseWakeLock() {
        try {
            wakeLock?.let {
                if (it.isHeld) {
                    it.release()
                    Log.d("AlertService", "✅ WakeLock released")
                }
            }
            wakeLock = null
        } catch (e: Exception) {
            Log.e("AlertService", "❌ Error releasing WakeLock", e)
        }
    }

    private fun createNotification(): Notification {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
        }
        
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        
        // Create a broadcast intent for dismissing the alert
        val dismissIntent = Intent(this, AlertDismissReceiver::class.java)
        val dismissPendingIntent = PendingIntent.getBroadcast(
            this,
            0,
            dismissIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("🚛 Waste Collection Truck Nearby!")
            .setContentText("Tap to dismiss the alert")
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(false) // Allow user to swipe away
            .setAutoCancel(true) // Dismiss when tapped
            .setContentIntent(dismissPendingIntent) // Stop service when notification tapped
            .setDeleteIntent(dismissPendingIntent) // Stop service when swiped away
            .setSound(null) // Explicitly disable notification sound
            .setOnlyAlertOnce(true) // Only alert once, not on updates
            .addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "DISMISS",
                dismissPendingIntent
            )
            .build()
    }

    private fun startAlertSound(spokenText: String) {
        stopAlertSound()
        Log.d("AlertService", "🔊 Starting spoken alert playback...")
        alertPlayer = SpokenAlertPlayer(
            context = this,
            spokenText = spokenText,
            onPlaybackFatal = { stopSelf() },
        ).also { it.start() }
    }

    private fun stopAlertSound() {
        Log.d("AlertService", "🛑 Stopping alert sound...")
        alertPlayer?.stop()
        alertPlayer = null
    }
}
