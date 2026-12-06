package com.example.resident_app

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView

class IncomingAlertActivity : Activity() {
    
    private var alertPlayer: SpokenAlertPlayer? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val handler = Handler(Looper.getMainLooper())
    
    // Auto-dismiss after 3 minutes
    private val autoDismissRunnable = Runnable {
        Log.d("IncomingAlertActivity", "⏰ Auto-dismissing after 3 minutes")
        dismissAlert()
    }
    
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        
        // Show activity over lock screen
        setupLockScreenDisplay()
        
        setContentView(R.layout.activity_incoming_alert)
        
        // Get alert data from intent
        val title = intent.getStringExtra("title") ?: "Waste Collection Alert"
        val body = intent.getStringExtra("body") ?: "Waste collection vehicle is nearby"
        val driverId = intent.getStringExtra("driverId") ?: "Unknown"
        
        // Setup UI
        findViewById<TextView>(R.id.tvAlertTitle).text = title
        findViewById<TextView>(R.id.tvBody).text = body
        findViewById<TextView>(R.id.tvDriverId).text = "Vehicle No: $driverId"
        
        findViewById<Button>(R.id.btnDismiss).setOnClickListener {
            Log.d("IncomingAlertActivity", "✅ User dismissed alert")
            dismissAlert()
        }
        
        // Acquire wake lock to keep screen on
        acquireWakeLock()
        
        // If the Android 14+ fallback path started AlertService, it already owns playback.
        // Avoid playing the custom sound twice when the user opens that notification.
        if (!intent.getBooleanExtra("alertServiceOwnsSound", false)) {
            startAlertSound()
        }
        
        // Auto-dismiss after 3 minutes
        handler.postDelayed(autoDismissRunnable, 3 * 60 * 1000)
        
        Log.d("IncomingAlertActivity", "🚨 Full-screen alert displayed: $title")
    }
    
    private fun setupLockScreenDisplay() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            // Android 8.1+: Modern approach
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            
            val keyguardManager = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
            keyguardManager.requestDismissKeyguard(this, null)
        } else {
            // Android 8.0 and below
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
    }
    
    private fun acquireWakeLock() {
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "ResidentApp::IncomingAlertWakeLock"
        ).apply {
            acquire(10 * 60 * 1000L) // 10 minutes
        }
        Log.d("IncomingAlertActivity", "🔓 WakeLock acquired")
    }
    
    private fun startAlertSound() {
        stopAlertSound()
        val spokenText = SpokenAlertPlayer.resolveSpokenText(
            spokenText = intent.getStringExtra("spokenText"),
            body = intent.getStringExtra("body"),
            street = intent.getStringExtra("street"),
            distanceMeters = intent.getStringExtra("distanceMeters"),
            vehicleNumber = intent.getStringExtra("vehicleNumber"),
        )
        alertPlayer = SpokenAlertPlayer(
            context = this,
            spokenText = spokenText,
        ).also { it.start() }
        Log.d("IncomingAlertActivity", "🔊 Spoken alert sound started")
    }
    
    private fun stopAlertSound() {
        alertPlayer?.stop()
        alertPlayer = null
    }
    
    private fun dismissAlert() {
        // Stop whichever playback path owns the alert.
        stopAlertSound()
        if (intent.getBooleanExtra("alertServiceOwnsSound", false)) {
            AlertService.stopService(this)
        }
        
        // Release wake lock
        wakeLock?.let {
            if (it.isHeld) {
                it.release()
                Log.d("IncomingAlertActivity", "🔒 WakeLock released")
            }
        }
        
        // Remove auto-dismiss callback
        handler.removeCallbacks(autoDismissRunnable)
        
        // Finish activity
        finish()
    }
    
    override fun onDestroy() {
        super.onDestroy()
        dismissAlert()
    }
    
    override fun onBackPressed() {
        // Allow back button to dismiss
        dismissAlert()
    }
}
