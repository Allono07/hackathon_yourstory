package com.example.resident_app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

class AlertDismissReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Log.d("AlertDismissReceiver", "🛑 Dismiss action received - stopping AlertService")
        
        // Stop the AlertService
        val serviceIntent = Intent(context, AlertService::class.java)
        context.stopService(serviceIntent)
    }
}
