package com.example.resident_app

import android.content.Context
import android.content.res.AssetFileDescriptor
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import java.util.Locale
import java.util.UUID

/**
 * Repeats the full proximity alert cycle:
 *   short attention chime (~1.1s) -> spoken English announcement -> brief gap -> repeat
 * Falls back cleanly to a short repeating beep loop if TextToSpeech is unavailable.
 */
class SpokenAlertPlayer(
    context: Context,
    private val spokenText: String?,
    private val onPlaybackFatal: (() -> Unit)? = null,
) {
    private val appContext = context.applicationContext
    private val handler = Handler(Looper.getMainLooper())
    private var mediaPlayer: MediaPlayer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var stopped = false
    private var activeUtteranceId: String? = null
    private var chimeFinishedForCycle = false

    private val replayRunnable = Runnable {
        if (!stopped) {
            playCycle()
        }
    }

    private val chimeCutoffRunnable = Runnable {
        finishChimeAndSpeak()
    }

    private val ttsWatchdogRunnable = Runnable {
        if (!stopped && activeUtteranceId != null) {
            Log.w(TAG, "TTS utterance timed out; repeating alert cycle")
            activeUtteranceId = null
            scheduleNextCycle(REPEAT_GAP_AFTER_SPEECH_MS)
        }
    }

    fun start() {
        stop()
        stopped = false
        initTtsIfNeeded()
        playCycle()
    }

    fun stop() {
        stopped = true
        activeUtteranceId = null
        chimeFinishedForCycle = false
        handler.removeCallbacksAndMessages(null)
        releaseMediaPlayer()
        releaseTts()
    }

    private fun initTtsIfNeeded() {
        if (spokenText.isNullOrBlank()) return
        try {
            tts = TextToSpeech(appContext) { status ->
                if (stopped) return@TextToSpeech
                if (status != TextToSpeech.SUCCESS) {
                    Log.w(TAG, "TTS init failed (status=$status); using chime loop")
                    ttsReady = false
                    return@TextToSpeech
                }
                val engine = tts ?: return@TextToSpeech
                val indiaEnglish = Locale.Builder()
                    .setLanguage("en")
                    .setRegion("IN")
                    .build()
                val localeResult = engine.isLanguageAvailable(indiaEnglish)
                val selectedLocale = if (localeResult >= TextToSpeech.LANG_AVAILABLE) {
                    indiaEnglish
                } else {
                    Locale.ENGLISH
                }
                val setResult = engine.setLanguage(selectedLocale)
                if (setResult == TextToSpeech.LANG_MISSING_DATA ||
                    setResult == TextToSpeech.LANG_NOT_SUPPORTED
                ) {
                    Log.w(TAG, "English TTS language unsupported; using chime loop")
                    ttsReady = false
                    return@TextToSpeech
                }
                engine.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                engine.setSpeechRate(1.0f)
                engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}

                    override fun onDone(utteranceId: String?) {
                        if (stopped || utteranceId != activeUtteranceId) return
                        activeUtteranceId = null
                        handler.removeCallbacks(ttsWatchdogRunnable)
                        scheduleNextCycle(REPEAT_GAP_AFTER_SPEECH_MS)
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) {
                        onSpeechError(utteranceId)
                    }

                    override fun onError(utteranceId: String?, errorCode: Int) {
                        onSpeechError(utteranceId)
                    }
                })
                ttsReady = true
                Log.d(TAG, "English TTS ready ($selectedLocale)")
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not initialize TextToSpeech; falling back to chime", e)
            ttsReady = false
        }
    }

    private fun onSpeechError(utteranceId: String?) {
        if (stopped || utteranceId != activeUtteranceId) return
        activeUtteranceId = null
        handler.removeCallbacks(ttsWatchdogRunnable)
        scheduleNextCycle(REPEAT_GAP_MS)
    }

    private fun playCycle() {
        if (stopped) return
        chimeFinishedForCycle = false
        releaseMediaPlayer()
        try {
            val player = MediaPlayer()
            val afd: AssetFileDescriptor =
                appContext.assets.openFd("flutter_assets/assets/sounds/truck_beep.mp3")
            player.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
            afd.close()
            player.setAudioAttributes(
                AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .build()
            )
            player.isLooping = false
            player.setVolume(1.0f, 1.0f)
            player.setOnCompletionListener {
                finishChimeAndSpeak()
            }
            player.prepare()
            player.start()
            mediaPlayer = player
            // truck_beep.mp3 is ~12.5s long; clip it cleanly to a short alert chime.
            handler.postDelayed(chimeCutoffRunnable, CHIME_MAX_DURATION_MS)
        } catch (e: Exception) {
            Log.e(TAG, "Error playing chime", e)
            releaseMediaPlayer()
            if (!speakNow()) {
                onPlaybackFatal?.invoke()
            }
        }
    }

    private fun finishChimeAndSpeak() {
        if (stopped || chimeFinishedForCycle) return
        chimeFinishedForCycle = true
        handler.removeCallbacks(chimeCutoffRunnable)
        releaseMediaPlayer()
        if (!speakNow()) {
            scheduleNextCycle(REPEAT_GAP_MS)
        }
    }

    private fun speakNow(): Boolean {
        val text = spokenText?.trim().orEmpty()
        val engine = tts
        if (stopped || !ttsReady || engine == null || text.isEmpty()) {
            return false
        }
        return try {
            val utteranceId = UUID.randomUUID().toString()
            activeUtteranceId = utteranceId
            val params = Bundle().apply {
                putInt(
                    TextToSpeech.Engine.KEY_PARAM_STREAM,
                    android.media.AudioManager.STREAM_ALARM
                )
            }
            val queued = engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId)
            if (queued == TextToSpeech.SUCCESS) {
                handler.removeCallbacks(ttsWatchdogRunnable)
                handler.postDelayed(ttsWatchdogRunnable, TTS_WATCHDOG_MS)
                true
            } else {
                activeUtteranceId = null
                false
            }
        } catch (e: Exception) {
            Log.w(TAG, "TTS speak failed; continuing chime loop", e)
            activeUtteranceId = null
            false
        }
    }

    private fun scheduleNextCycle(delayMs: Long) {
        if (stopped) return
        handler.removeCallbacks(replayRunnable)
        handler.postDelayed(replayRunnable, delayMs)
    }

    private fun releaseMediaPlayer() {
        mediaPlayer?.apply {
            try {
                if (isPlaying) stop()
            } catch (_: Exception) {}
            try {
                release()
            } catch (_: Exception) {}
        }
        mediaPlayer = null
    }

    private fun releaseTts() {
        tts?.apply {
            try {
                stop()
            } catch (_: Exception) {}
            try {
                shutdown()
            } catch (_: Exception) {}
        }
        tts = null
        ttsReady = false
    }

    companion object {
        private const val TAG = "SpokenAlertPlayer"
        private const val CHIME_MAX_DURATION_MS = 1100L
        private const val REPEAT_GAP_MS = 1200L
        private const val REPEAT_GAP_AFTER_SPEECH_MS = 1600L
        private const val TTS_WATCHDOG_MS = 10000L

        private fun formatVehicleForSpeech(vehicleNumber: String?): String {
            val clean = vehicleNumber?.trim()?.uppercase(Locale.ENGLISH).orEmpty()
            if (clean.isEmpty()) return ""
            return clean
                .replace(Regex("[-_]+"), " ")
                .replace(Regex("([A-Z])(?=[A-Z0-9])"), "$1 ")
                .replace(Regex("(\\d)(?=[A-Z])"), "$1 ")
                .replace(Regex("\\s+"), " ")
                .trim()
        }

        fun resolveSpokenText(
            spokenText: String?,
            body: String?,
            street: String?,
            distanceMeters: String?,
            vehicleNumber: String? = null,
        ): String {
            val direct = spokenText?.trim().orEmpty()
            if (direct.isNotEmpty()) return direct

            val cleanBody = body?.trim().orEmpty()
            val cleanStreet = street?.trim().orEmpty()
            val readableVehicle = formatVehicleForSpeech(vehicleNumber)
            val meters = distanceMeters?.trim()?.toIntOrNull()
            if (meters != null) {
                val parts = mutableListOf("TrashBuddy is $meters meters away")
                if (readableVehicle.isNotEmpty()) {
                    parts.add("vehicle number $readableVehicle")
                }
                if (cleanStreet.isNotEmpty()) {
                    parts.add("near $cleanStreet")
                }
                return "${parts.joinToString(", ")}."
            }
            return if (cleanBody.isNotEmpty()) {
                cleanBody
            } else {
                "TrashBuddy waste collection auto is nearby."
            }
        }
    }
}
