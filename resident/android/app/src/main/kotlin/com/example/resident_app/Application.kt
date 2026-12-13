package com.example.resident_app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import io.flutter.app.FlutterApplication

class Application : FlutterApplication() {
    
    override fun onCreate() {
        super.onCreate()
        Log.d("MyApp", "========================================")
        Log.d("MyApp", "🚀 Application.onCreate() called")
        Log.d("MyApp", "========================================")
        
        // Create notification channels on app startup
        createNotificationChannels()

        // Cancel legacy keep-alive jobs after upgrading. Flutter registers devices with authenticated requests.
        androidx.work.WorkManager.getInstance(this).cancelUniqueWork("FCMTokenSyncWork")
        androidx.work.WorkManager.getInstance(this).cancelUniqueWork("FCMTokenImmediateSyncWork")
    }
    
    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            
            // 1. FCM Silent Channel (for regular FCM notifications - no sound)
            val fcmChannel = NotificationChannel(
                "fcm_silent_channel",
                "FCM Silent",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Silent channel for FCM notifications - custom sound handled by app"
                setSound(null, null)
                enableVibration(false)
            }
            notificationManager.createNotificationChannel(fcmChannel)
            Log.d("MyApp", "✅ Created notification channel: fcm_silent_channel")
            
            // 2. Truck Alert Channel (for AlertService foreground notification + sound)
            val alertChannel = NotificationChannel(
                "TruckAlertChannel",
                "Truck Alert",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Waste collection truck nearby alerts"
                setSound(null, null) // No sound from notification itself - MediaPlayer handles sound
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 500, 250, 500)
            }
            notificationManager.createNotificationChannel(alertChannel)
            Log.d("MyApp", "✅ Created notification channel: TruckAlertChannel")

            // 3. Service Updates Channel (default FCM channel for broadcasts, route issues, & collection updates)
            MyFirebaseMessagingService.ensureServiceUpdatesChannel(this)
            Log.d("MyApp", "✅ Ensured notification channel: ${MyFirebaseMessagingService.SERVICE_UPDATES_CHANNEL_ID}")
            
            Log.d("MyApp", "========================================")
            Log.d("MyApp", "✅ All notification channels created successfully")
            Log.d("MyApp", "========================================")
        }
    }

    companion object {
        fun startAlertServiceFromContext(context: Context) {
            Log.d("MyApp", "Starting AlertService from Application helper")
            val intent = Intent(context, AlertService::class.java)
            context.startForegroundService(intent)
        }
    }
}
