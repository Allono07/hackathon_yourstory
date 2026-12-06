package com.example.resident_app

import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class MyFirebaseMessagingService : FirebaseMessagingService() {
    
    companion object {
        private const val TAG = "MyFCMService"
    }
    
    override fun onCreate() {
        super.onCreate()
        Log.d(TAG, "=========================================")
        Log.d(TAG, "🔧 MyFirebaseMessagingService CREATED")
        Log.d(TAG, "=========================================")
    }
    
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        if (!getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE).getBoolean("flutter.notifications_session_active", false)) return

        Log.d(TAG, "=========================================")
        Log.d(TAG, "📨 Message received in MyFirebaseMessagingService")
        Log.d(TAG, "From: ${remoteMessage.from}")
        Log.d(TAG, "Message ID: ${remoteMessage.messageId}")
        Log.d(TAG, "Data payload: ${remoteMessage.data}")
        Log.d(TAG, "Data keys: ${remoteMessage.data.keys}")
        Log.d(TAG, "Priority: ${remoteMessage.priority}")
        Log.d(TAG, "Original Priority: ${remoteMessage.originalPriority}")
        
        remoteMessage.notification?.let {
            Log.d(TAG, "⚠️  WARNING: Notification field present!")
            Log.d(TAG, "   Title: ${it.title}")
            Log.d(TAG, "   Body: ${it.body}")
            Log.d(TAG, "   NOTE: When notification field exists, this service may NOT be called in background/killed state!")
        } ?: Log.d(TAG, "✅ No notification field (data-only message - GOOD for background)")
        Log.d(TAG, "=========================================")
        
        // Check message type and handle accordingly
        val messageType = remoteMessage.data["type"]
        Log.d(TAG, "Message type: $messageType")
        
        // Handle both old format (with checkpointId) and new format (with type field)
        val isWasteAlert = when {
            // New format: type = waste_collection_street_alert
            messageType == "waste_collection_street_alert" -> {
                Log.d(TAG, "🚛 WASTE COLLECTION STREET ALERT (New Format)")
                Log.d(TAG, "   Driver ID: ${remoteMessage.data["driverId"]}")
                Log.d(TAG, "   Street: ${remoteMessage.data["street"]}")
                Log.d(TAG, "   Area: ${remoteMessage.data["area"]}")
                Log.d(TAG, "   Title: ${remoteMessage.data["title"]}")
                Log.d(TAG, "   Body: ${remoteMessage.data["body"]}")
                Log.d(TAG, "   Timestamp: ${remoteMessage.data["timestamp"]}")
                true
            }
            // Old format: has checkpointId and distance
            remoteMessage.data.containsKey("checkpointId") && remoteMessage.data.containsKey("distance") -> {
                Log.d(TAG, "🚛 TRUCK ALERT (Old Format)")
                Log.d(TAG, "   Checkpoint: ${remoteMessage.data["checkpointId"]}")
                Log.d(TAG, "   Driver: ${remoteMessage.data["driverId"]}")
                Log.d(TAG, "   Distance: ${remoteMessage.data["distance"]}m")
                Log.d(TAG, "   Timestamp: ${remoteMessage.data["timestamp"]}")
                true
            }
            else -> {
                Log.d(TAG, "ℹ️  Not a waste collection alert")
                false
            }
        }
        
        if (isWasteAlert) {
            Log.d(TAG, "=========================================")
            Log.d(TAG, "🚀 Deciding alert strategy...")
            Log.d(TAG, "   App State: ${if (MainActivity.instance != null) "FOREGROUND" else "BACKGROUND/KILLED"}")
            
            // Check if screen is locked
            val keyguardManager = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
            val isScreenLocked = keyguardManager.isKeyguardLocked
            
            Log.d(TAG, "   Screen Locked: $isScreenLocked")
            Log.d(TAG, "=========================================")
            
            if (isScreenLocked) {
                // Screen is locked: Use full-screen intent notification (WhatsApp-style)
                Log.d(TAG, "📱 Screen LOCKED → Using full-screen intent notification")
                showFullScreenAlert(remoteMessage.data)
            } else {
                // Screen is unlocked: Use AlertService with continuous sound
                Log.d(TAG, "🔊 Screen UNLOCKED → Using AlertService with continuous sound")
                startAlertService(remoteMessage.data)
            }
            
            // Send data to Flutter if app is in foreground
            try {
                MainActivity.instance?.let { activity ->
                    // Prepare alert data for Flutter (works with both formats)
                    val alertData = hashMapOf<String, Any?>(
                        // New format fields
                        "type" to remoteMessage.data["type"],
                        "street" to remoteMessage.data["street"],
                        "area" to remoteMessage.data["area"],
                        // Common fields
                        "driverId" to remoteMessage.data["driverId"],
                        "timestamp" to remoteMessage.data["timestamp"],
                        "title" to (remoteMessage.data["title"] ?: remoteMessage.notification?.title),
                        "body" to (remoteMessage.data["body"] ?: remoteMessage.notification?.body),
                        // Old format fields (for backward compatibility)
                        "checkpointId" to remoteMessage.data["checkpointId"],
                        "distance" to remoteMessage.data["distance"]
                    )
                    activity.runOnUiThread {
                        activity.sendToFlutter("onTruckAlert", alertData)
                    }
                    Log.d(TAG, "✅ Alert data sent to Flutter")
                } ?: Log.d(TAG, "MainActivity not available, Flutter notification skipped")
            } catch (e: Exception) {
                Log.e(TAG, "❌ Error sending to Flutter", e)
            }
        }
    }
    
    private fun startAlertService(data: Map<String, String> = emptyMap()) {
        try {
            val intent = Intent(this, AlertService::class.java).apply {
                putExtra("body", data["body"])
                putExtra("street", data["street"])
                putExtra("distanceMeters", data["distanceMeters"] ?: data["distance"])
                putExtra("vehicleNumber", data["vehicleNumber"])
                putExtra("spokenText", data["spokenText"])
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(intent)
                Log.d(TAG, "✅ AlertService started (foreground service)")
            } else {
                startService(intent)
                Log.d(TAG, "✅ AlertService started")
            }
        } catch (e: Exception) {
            Log.e(TAG, "❌ Error starting AlertService: ${e.message}", e)
        }
    }
    
    private fun showFullScreenAlert(data: Map<String, String>) {
        try {
            // Check if we can use full-screen intent on Android 14+
            val canUseFullScreen = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                notificationManager.canUseFullScreenIntent()
            } else {
                true // Automatically granted on Android 13 and below
            }
            
            // Get alert data
            val title = data["title"] ?: "Waste Collection Alert"
            val body = data["body"] ?: "Waste collection vehicle is nearby"
            val driverId = data["driverId"] ?: "Unknown"
            
            if (!canUseFullScreen && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                Log.w(TAG, "⚠️  Full-screen intent permission NOT granted (Android 14+)")
                Log.w(TAG, "   Full-screen access is unavailable; starting the audible foreground alert and showing a heads-up notification")
                // Android 14+ may deny full-screen access to apps outside the calling/alarm use cases.
                // Keep the custom alert audible even when the system will not launch the activity.
                startAlertService(data)
                showFallbackNotification(title, body, driverId)
                return
            }
            
            // Create notification channel for full-screen alerts
            createFullScreenChannel()
            
            // Create intent for full-screen activity
            val fullScreenIntent = Intent(this, IncomingAlertActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or 
                        Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("title", title)
                putExtra("body", body)
                putExtra("driverId", driverId)
                putExtra("street", data["street"])
                putExtra("distanceMeters", data["distanceMeters"] ?: data["distance"])
                putExtra("vehicleNumber", data["vehicleNumber"])
                putExtra("spokenText", data["spokenText"])
            }
            
            val fullScreenPendingIntent = PendingIntent.getActivity(
                this,
                System.currentTimeMillis().toInt(),
                fullScreenIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            
            // Build high-priority notification with full-screen intent
            val notification = NotificationCompat.Builder(this, "incoming_alert_channel")
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle()
                    .bigText("$body\nVehicle No: $driverId"))
                .setContentIntent(fullScreenPendingIntent)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setFullScreenIntent(fullScreenPendingIntent, true) // Let system launch activity
                .setAutoCancel(true)
                .setOngoing(false)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC) // Show on lock screen
                .setSound(null)  // Disable notification sound
                .setVibrate(longArrayOf(0, 500, 250, 500))  // Keep vibration
                .build()
            
            // Show notification - this will trigger full-screen intent on compatible devices
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.notify(System.currentTimeMillis().toInt(), notification)
            
            Log.d(TAG, "✅ Full-screen intent notification shown (permission: $canUseFullScreen)")
            Log.d(TAG, "   System will automatically launch full-screen activity")
            Log.d(TAG, "   No direct startActivity() call needed - notification system handles it")
        } catch (e: Exception) {
            Log.e(TAG, "❌ Error showing full-screen alert", e)
            e.printStackTrace()
        }
    }
    
    private fun showFallbackNotification(title: String, body: String, driverId: String) {
        try {
            createFullScreenChannel()
            
            // Create intent for activity (will open when notification is tapped)
            val tapIntent = Intent(this, IncomingAlertActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or 
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
                putExtra("title", title)
                putExtra("body", body)
                putExtra("driverId", driverId)
                putExtra("alertServiceOwnsSound", true)
            }
            
            val tapPendingIntent = PendingIntent.getActivity(
                this,
                0,
                tapIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            
            // Build high-priority notification (will show as heads-up)
            val notification = NotificationCompat.Builder(this, "incoming_alert_channel")
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle()
                    .bigText("$body\nVehicle No: $driverId"))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setContentIntent(tapPendingIntent)
                .setAutoCancel(true)
                .setOngoing(false)
                .setVibrate(longArrayOf(0, 500, 250, 500))
                // This channel is intentionally silent. AlertService plays the custom sound;
                // notification defaults cannot override a channel's sound setting on Android 8+.
                .build()
            
            // Show notification
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.notify(System.currentTimeMillis().toInt(), notification)
            
            Log.d(TAG, "✅ Fallback notification shown (tap to open alert)")
        } catch (e: Exception) {
            Log.e(TAG, "❌ Error showing fallback notification", e)
        }
    }
    
    private fun createFullScreenChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channelId = "incoming_alert_channel"
            val channelName = "Incoming Alerts"
            val importance = NotificationManager.IMPORTANCE_HIGH
            
            val channel = NotificationChannel(channelId, channelName, importance).apply {
                description = "Full-screen notifications for waste collection alerts"
                setSound(null, null) // Sound handled by the Activity
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 500, 250, 500)
            }
            
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.createNotificationChannel(channel)
            Log.d(TAG, "✅ Full-screen notification channel created")
        }
    }
    
    override fun onNewToken(token: String) {
        Log.d(TAG, "=========================================")
        Log.d(TAG, "🔄 New FCM token generated")
        Log.d(TAG, "=========================================")
        
        // Save new token in SharedPreferences natively so it's persisted immediately (even if killed)
        try {
            val prefs = getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
            prefs.edit().putString("flutter.fcm_token", token).commit()
            Log.d(TAG, "✅ Saved new FCM token to SharedPreferences natively")
        } catch (e: Exception) {
            Log.e(TAG, "❌ Error saving new token in SharedPreferences natively", e)
        }

        // Send new token to Flutter if app is active
        try {
            MainActivity.instance?.let { activity ->
                activity.runOnUiThread {
                    activity.sendToFlutter("onNewToken", token)
                }
                Log.d(TAG, "✅ New token sent to Flutter")
            } ?: Log.d(TAG, "MainActivity not available, token update will be retrieved on app start")
        } catch (e: Exception) {
            Log.e(TAG, "❌ Error sending token to Flutter", e)
        }
    }
}
