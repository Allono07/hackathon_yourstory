package com.example.driver_tracking_app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.util.Log
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
	private val voiceMethodChannel = "com.example.driver_tracking_app/voice_audio"
	private val voiceEventChannel = "com.example.driver_tracking_app/voice_audio_mic"
	private var voiceAudio: VoiceDuplexAudio? = null

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)

		// Ensure the notification channel used by the background service exists
		if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
			val channelId = "rider_pinging_channel"
			val channelName = "Rider Ping"
			val channel = NotificationChannel(
				channelId,
				channelName,
				NotificationManager.IMPORTANCE_LOW
			)
			val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
			manager.createNotificationChannel(channel)
		}
	}

	override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
		super.configureFlutterEngine(flutterEngine)

		val duplex = VoiceDuplexAudio(applicationContext)
		voiceAudio = duplex

		EventChannel(flutterEngine.dartExecutor.binaryMessenger, voiceEventChannel)
			.setStreamHandler(object : EventChannel.StreamHandler {
				override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
					duplex.setEventSink(events)
				}

				override fun onCancel(arguments: Any?) {
					duplex.setEventSink(null)
				}
			})

		MethodChannel(flutterEngine.dartExecutor.binaryMessenger, voiceMethodChannel)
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

	override fun onDestroy() {
		voiceAudio?.stop()
		voiceAudio = null
		super.onDestroy()
	}
}
