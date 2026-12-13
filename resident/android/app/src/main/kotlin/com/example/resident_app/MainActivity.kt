package com.example.resident_app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.ActivityManager
import android.app.AppOpsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import com.google.firebase.messaging.FirebaseMessaging
import android.util.Log

class MainActivity : FlutterActivity() {
    
    private val CHANNEL = "com.example.resident_app/native"
    private val VOICE_METHOD_CHANNEL = "com.example.resident_app/voice_audio"
    private val VOICE_EVENT_CHANNEL = "com.example.resident_app/voice_audio_mic"
    private var methodChannel: MethodChannel? = null
    private var voiceAudio: VoiceDuplexAudio? = null
    private var pendingServiceUpdate: Map<String, Any?>? = null
    private val NOTIFICATION_PERMISSION_REQUEST_CODE = 1001
    
    companion object {
        var instance: MainActivity? = null
            private set
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        
        instance = this
        pendingServiceUpdate = extractServiceUpdate(intent)
        
        // Create silent notification channel for FCM (truck alerts) and audible channel for service updates
        createSilentFCMChannel()
        MyFirebaseMessagingService.ensureServiceUpdatesChannel(this)
        
        // Check full-screen intent permission on startup (Android 14+)
        checkFullScreenIntentPermissionOnStartup()
        
        // Setup MethodChannel for native communication
        methodChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
        methodChannel?.setMethodCallHandler { call, result ->
            when (call.method) {
                "requestNotificationPermission" -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        // Android 13+ requires POST_NOTIFICATIONS permission
                        when {
                            ContextCompat.checkSelfPermission(
                                this,
                                android.Manifest.permission.POST_NOTIFICATIONS
                            ) == PackageManager.PERMISSION_GRANTED -> {
                                Log.d("MainActivity", "✅ Notification permission already granted")
                                result.success(true)
                            }
                            else -> {
                                Log.d("MainActivity", "📋 Requesting notification permission...")
                                ActivityCompat.requestPermissions(
                                    this,
                                    arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),
                                    NOTIFICATION_PERMISSION_REQUEST_CODE
                                )
                                result.success(null) // Will be handled in onRequestPermissionsResult
                            }
                        }
                    } else {
                        // Below Android 13, permission is granted by default
                        Log.d("MainActivity", "✅ Notification permission granted by default (Android < 13)")
                        result.success(true)
                    }
                }
                
                "getFCMToken" -> {
                    // Get FCM token from native Firebase SDK
                    FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                        if (task.isSuccessful) {
                            val token = task.result
                            Log.d("MainActivity", "✅ FCM token retrieved")
                            result.success(token)
                        } else {
                            Log.e("MainActivity", "❌ Failed to get FCM token", task.exception)
                            result.error("TOKEN_ERROR", "Failed to get FCM token", task.exception?.message)
                        }
                    }
                }

                "deleteFCMToken" -> {
                    // Delete FCM token
                    FirebaseMessaging.getInstance().deleteToken().addOnCompleteListener { task ->
                        if (task.isSuccessful) {
                            Log.d("MainActivity", "✅ FCM Token deleted")
                            result.success(true)
                        } else {
                            Log.e("MainActivity", "❌ Failed to delete FCM token", task.exception)
                            result.error("DELETE_ERROR", "Failed to delete FCM token", task.exception?.message)
                        }
                    }
                }
                
                "stopAlertService" -> {
                    try {
                        AlertService.stopService(this)
                        result.success(true)
                    } catch (e: Exception) {
                        Log.e("MainActivity", "❌ Error stopping alert service", e)
                        result.error("STOP_ERROR", "Failed to stop alert service", e.message)
                    }
                }
                
                "openBatterySettings" -> {
                    try {
                        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                                data = Uri.parse("package:$packageName")
                            }
                        } else {
                            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                                data = Uri.parse("package:$packageName")
                            }
                        }
                        startActivity(intent)
                        Log.d("MainActivity", "✅ Opened battery optimization settings")
                        result.success(true)
                    } catch (e: Exception) {
                        Log.e("MainActivity", "❌ Error opening battery settings", e)
                        result.error("SETTINGS_ERROR", "Failed to open battery settings", e.message)
                    }
                }

                "openBackgroundActivitySettings" -> {
                    try {
                        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                            data = Uri.parse("package:$packageName")
                        }
                        startActivity(intent)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("SETTINGS_ERROR", "Failed to open app settings", e.message)
                    }
                }

                "getBackgroundRestrictions" -> {
                    try {
                        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
                        val batteryOptimizationDisabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            powerManager.isIgnoringBatteryOptimizations(packageName)
                        } else {
                            true
                        }
                        val appOps = getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
                        val backgroundRunMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            appOps.checkOpNoThrow("android:run_any_in_background", applicationInfo.uid, packageName)
                        } else {
                            appOps.checkOpNoThrow("android:run_in_background", applicationInfo.uid, packageName)
                        }
                        val backgroundRestricted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                            (getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).isBackgroundRestricted
                        val backgroundActivityAllowed =
                            backgroundRunMode != AppOpsManager.MODE_IGNORED &&
                            backgroundRunMode != AppOpsManager.MODE_ERRORED &&
                            !backgroundRestricted
                        result.success(mapOf(
                            "batteryOptimizationDisabled" to batteryOptimizationDisabled,
                            "backgroundActivityAllowed" to backgroundActivityAllowed
                        ))
                    } catch (e: Exception) {
                        Log.e("MainActivity", "Failed to check background restrictions", e)
                        result.error("RESTRICTION_CHECK_ERROR", "Failed to check background settings", e.message)
                    }
                }
                
                "checkFullScreenPermission" -> {
                    try {
                        val hasPermission = checkFullScreenIntentPermission()
                        Log.d("MainActivity", "📱 Full-screen intent permission: $hasPermission")
                        result.success(hasPermission)
                    } catch (e: Exception) {
                        Log.e("MainActivity", "❌ Error checking full-screen permission", e)
                        result.error("PERMISSION_CHECK_ERROR", "Failed to check permission", e.message)
                    }
                }
                
                "requestFullScreenPermission" -> {
                    try {
                        requestFullScreenIntentPermission()
                        result.success(true)
                    } catch (e: Exception) {
                        Log.e("MainActivity", "❌ Error requesting full-screen permission", e)
                        result.error("PERMISSION_REQUEST_ERROR", "Failed to request permission", e.message)
                    }
                }
                
                "getInitialServiceUpdate" -> {
                    val data = pendingServiceUpdate
                    pendingServiceUpdate = null
                    result.success(data)
                }

                else -> {
                    result.notImplemented()
                }
            }
        }

        val duplex = VoiceDuplexAudio(applicationContext)
        voiceAudio = duplex

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, VOICE_EVENT_CHANNEL)
            .setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    duplex.setEventSink(events)
                }

                override fun onCancel(arguments: Any?) {
                    duplex.setEventSink(null)
                }
            })

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, VOICE_METHOD_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "start" -> {
                        try {
                            duplex.start()
                            result.success(true)
                        } catch (e: Exception) {
                            Log.e("MainActivity", "Failed to start voice duplex audio", e)
                            result.error("VOICE_START_ERROR", e.message, null)
                        }
                    }
                    "playPcm" -> {
                        val bytes = call.argument<ByteArray>("bytes")
                        if (bytes != null) {
                            duplex.playPcm(bytes)
                        }
                        result.success(true)
                    }
                    "flushPlayback" -> {
                        duplex.flushPlayback()
                        result.success(true)
                    }
                    "stop" -> {
                        duplex.stop()
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val update = extractServiceUpdate(intent)
        if (update != null) {
            sendToFlutter("onServiceUpdate", update)
        }
    }

    private fun extractServiceUpdate(intent: Intent?): Map<String, Any?>? {
        val extras = intent?.extras ?: return null
        val rawType = extras.getString("service_update_type")
            ?: extras.getString("type")
            ?: return null
        if (rawType !in setOf("waste_collection_completed", "waste_route_issue", "waste_admin_broadcast")) {
            return null
        }
        val driverId = extras.getString("service_update_driver_id") ?: extras.getString("driverId") ?: ""
        val type = if (rawType == "waste_route_issue" && driverId == "admin-broadcast") {
            "waste_admin_broadcast"
        } else {
            rawType
        }
        val title = extras.getString("service_update_title") ?: extras.getString("title") ?: ""
        val body = extras.getString("service_update_body") ?: extras.getString("body") ?: ""
        val street = extras.getString("service_update_street") ?: extras.getString("street") ?: ""
        val reason = extras.getString("service_update_reason") ?: extras.getString("reason") ?: ""
        val timestamp = extras.getString("timestamp")

        MyFirebaseMessagingService.saveLocalNotification(
            context = this,
            type = type,
            title = if (title.isNotBlank()) title else "TrashBuddy collection update",
            body = body,
            street = street,
            reason = reason,
            driverId = driverId,
            timestamp = timestamp
        )

        return mapOf(
            "type" to type,
            "title" to title.ifBlank { null },
            "body" to body.ifBlank { null },
            "street" to street.ifBlank { null },
            "reason" to reason.ifBlank { null },
            "driverId" to driverId.ifBlank { null },
            "timestamp" to timestamp
        )
    }

    override fun onDestroy() {
        voiceAudio?.stop()
        voiceAudio = null
        super.onDestroy()
        instance = null
    }
    
    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        
        when (requestCode) {
            NOTIFICATION_PERMISSION_REQUEST_CODE -> {
                val granted = grantResults.isNotEmpty() && 
                             grantResults[0] == PackageManager.PERMISSION_GRANTED
                
                if (granted) {
                    Log.d("MainActivity", "✅ Notification permission granted by user")
                    sendToFlutter("onNotificationPermissionGranted", true)
                } else {
                    Log.d("MainActivity", "❌ Notification permission denied by user")
                    sendToFlutter("onNotificationPermissionGranted", false)
                }
            }
        }
    }
    
    private fun createSilentFCMChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channelId = "fcm_silent_channel"
            val channelName = "FCM Silent"
            val importance = NotificationManager.IMPORTANCE_HIGH
            
            val channel = NotificationChannel(channelId, channelName, importance).apply {
                description = "Silent channel for FCM notifications - custom sound handled by app"
                setSound(null, null) // No sound from FCM notification
                enableVibration(false) // No vibration from FCM notification
            }
            
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.createNotificationChannel(channel)
        }
    }
    
    // Method to send callbacks to Flutter (called from MyFirebaseMessagingService)
    fun sendToFlutter(method: String, arguments: Any?) {
        methodChannel?.invokeMethod(method, arguments)
    }
    
    // Check if full-screen intent permission is granted (Android 14+)
    private fun checkFullScreenIntentPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) { // API 34
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.canUseFullScreenIntent()
        } else {
            // Permission is automatically granted on Android 13 and below
            true
        }
    }
    
    // Request full-screen intent permission by opening settings (Android 14+)
    private fun requestFullScreenIntentPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) { // API 34
            try {
                val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
                Log.d("MainActivity", "📱 Opened full-screen intent permission settings")
            } catch (e: Exception) {
                Log.e("MainActivity", "❌ Error opening full-screen permission settings", e)
                // Fallback to app details settings
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
            }
        } else {
            Log.d("MainActivity", "✅ Full-screen intent permission not required (Android < 14)")
        }
    }
    
    // Check permission on startup and log status
    private fun checkFullScreenIntentPermissionOnStartup() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) { // API 34
            val hasPermission = checkFullScreenIntentPermission()
            if (hasPermission) {
                Log.d("MainActivity", "✅ Full-screen intent permission is GRANTED (Android 14+)")
            } else {
                Log.w("MainActivity", "⚠️  Full-screen intent permission is NOT GRANTED (Android 14+)")
                Log.w("MainActivity", "   Full-screen alerts will not work until permission is granted")
                Log.w("MainActivity", "   User needs to enable in Settings > Apps > Resident App > Full screen intent")
            }
        } else {
            Log.d("MainActivity", "✅ Full-screen intent permission automatically granted (Android < 14)")
        }
    }
}
