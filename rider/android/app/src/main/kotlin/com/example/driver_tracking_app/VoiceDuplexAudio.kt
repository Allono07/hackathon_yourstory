package com.example.driver_tracking_app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.util.Log
import io.flutter.plugin.common.EventChannel
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max
import kotlin.math.min

/**
 * Full-duplex 16kHz PCM16 capture + 24kHz PCM16 playback configured for
 * VOICE_COMMUNICATION so hardware AcousticEchoCanceler and NoiseSuppressor
 * isolate the rider's voice in noisy streets and prevent speaker echo.
 */
class VoiceDuplexAudio(private val context: Context) {

    companion object {
        private const val TAG = "VoiceDuplexAudio"
        private const val CAPTURE_SAMPLE_RATE = 16000
        private const val PLAYBACK_SAMPLE_RATE = 24000
        private const val CAPTURE_FRAME_BYTES = 3200 // 100ms @ 16kHz mono PCM16
        private const val PLAYBACK_SLICE_BYTES = 960 // 20ms @ 24kHz mono PCM16
    }

    private data class PlaybackChunk(val generation: Long, val data: ByteArray)

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val trackLock = Any()
    private val running = AtomicBoolean(false)
    private val playbackGeneration = AtomicLong(0L)
    private val playbackQueue = LinkedBlockingQueue<PlaybackChunk>()

    @Volatile
    private var eventSink: EventChannel.EventSink? = null

    private var audioRecord: AudioRecord? = null
    private var audioTrack: AudioTrack? = null
    private var echoCanceler: AcousticEchoCanceler? = null
    private var noiseSuppressor: NoiseSuppressor? = null
    private var autoGainControl: AutomaticGainControl? = null

    private var captureThread: Thread? = null
    private var playbackThread: Thread? = null

    private var previousAudioMode: Int = AudioManager.MODE_NORMAL
    private var previousSpeakerphoneOn: Boolean = false
    private var focusRequest: AudioFocusRequest? = null

    fun setEventSink(sink: EventChannel.EventSink?) {
        eventSink = sink
    }

    fun start() {
        if (running.get()) {
            return
        }

        configureCommunicationAudioMode()

        val minCaptureBuf = AudioRecord.getMinBufferSize(
            CAPTURE_SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        val captureBufSize = max(minCaptureBuf * 2, CAPTURE_FRAME_BYTES * 4)

        val record = AudioRecord.Builder()
            .setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(CAPTURE_SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                    .build(),
            )
            .setBufferSizeInBytes(captureBufSize)
            .build()

        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            restoreAudioMode()
            throw IllegalStateException("Could not initialize voice microphone")
        }

        val sessionId = record.audioSessionId
        if (AcousticEchoCanceler.isAvailable()) {
            echoCanceler = AcousticEchoCanceler.create(sessionId)?.apply { enabled = true }
        }
        if (NoiseSuppressor.isAvailable()) {
            noiseSuppressor = NoiseSuppressor.create(sessionId)?.apply { enabled = true }
        }
        if (AutomaticGainControl.isAvailable()) {
            autoGainControl = AutomaticGainControl.create(sessionId)?.apply { enabled = true }
        }
        Log.d(
            TAG,
            "AEC=${echoCanceler?.enabled ?: false} NS=${noiseSuppressor?.enabled ?: false} AGC=${autoGainControl?.enabled ?: false}",
        )

        val minPlaybackBuf = AudioTrack.getMinBufferSize(
            PLAYBACK_SAMPLE_RATE,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        val playbackBufSize = max(minPlaybackBuf * 2, 8192)

        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(PLAYBACK_SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setBufferSizeInBytes(playbackBufSize)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()

        if (track.state != AudioTrack.STATE_INITIALIZED) {
            track.release()
            releaseEffects()
            record.release()
            restoreAudioMode()
            throw IllegalStateException("Could not initialize voice audio output")
        }

        audioRecord = record
        audioTrack = track
        playbackQueue.clear()
        playbackGeneration.incrementAndGet()
        running.set(true)

        track.play()
        record.startRecording()

        captureThread = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
            val buffer = ByteArray(CAPTURE_FRAME_BYTES)
            while (running.get()) {
                val read = record.read(buffer, 0, buffer.size)
                val evenRead = read and 1.inv()
                if (evenRead > 0) {
                    val frame = buffer.copyOf(evenRead)
                    mainHandler.post {
                        if (running.get()) {
                            eventSink?.success(frame)
                        }
                    }
                } else if (read < 0) {
                    Log.w(TAG, "AudioRecord.read returned $read")
                    mainHandler.post {
                        if (running.get()) {
                            eventSink?.error(
                                "CAPTURE_ERROR",
                                "Microphone capture stopped ($read)",
                                null,
                            )
                        }
                    }
                    break
                }
            }
        }, "RiderVoiceCaptureThread").apply { start() }

        playbackThread = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
            while (running.get()) {
                val chunk = try {
                    playbackQueue.poll(80, TimeUnit.MILLISECONDS)
                } catch (_: InterruptedException) {
                    null
                } ?: continue

                if (chunk.generation != playbackGeneration.get()) {
                    continue
                }

                var offset = 0
                val data = chunk.data
                while (offset < data.size && running.get() && chunk.generation == playbackGeneration.get()) {
                    val len = min(PLAYBACK_SLICE_BYTES, data.size - offset)
                    synchronized(trackLock) {
                        if (!running.get() || chunk.generation != playbackGeneration.get()) {
                            return@synchronized
                        }
                        val written = track.write(data, offset, len, AudioTrack.WRITE_BLOCKING)
                        if (written <= 0) {
                            offset = data.size
                        } else {
                            offset += written
                        }
                    }
                }
            }
        }, "RiderVoicePlaybackThread").apply { start() }
    }

    fun playPcm(bytes: ByteArray) {
        if (!running.get() || bytes.isEmpty()) return
        playbackQueue.offer(PlaybackChunk(playbackGeneration.get(), bytes))
    }

    fun flushPlayback() {
        playbackGeneration.incrementAndGet()
        playbackQueue.clear()
        synchronized(trackLock) {
            val track = audioTrack ?: return
            try {
                track.pause()
                track.flush()
                if (running.get()) {
                    track.play()
                }
            } catch (e: IllegalStateException) {
                Log.w(TAG, "flushPlayback ignored: ${e.message}")
            }
        }
    }

    fun stop() {
        if (!running.getAndSet(false)) {
            return
        }

        playbackGeneration.incrementAndGet()
        playbackQueue.clear()

        try {
            audioRecord?.stop()
        } catch (_: Exception) {
        }
        try {
            synchronized(trackLock) {
                audioTrack?.pause()
                audioTrack?.flush()
                audioTrack?.stop()
            }
        } catch (_: Exception) {
        }

        captureThread?.join(300)
        captureThread = null
        playbackThread?.join(300)
        playbackThread = null

        releaseEffects()

        try {
            audioRecord?.release()
        } catch (_: Exception) {
        }
        audioRecord = null

        synchronized(trackLock) {
            try {
                audioTrack?.release()
            } catch (_: Exception) {
            }
            audioTrack = null
        }

        restoreAudioMode()
    }

    private fun releaseEffects() {
        try {
            echoCanceler?.release()
        } catch (_: Exception) {
        }
        echoCanceler = null
        try {
            noiseSuppressor?.release()
        } catch (_: Exception) {
        }
        noiseSuppressor = null
        try {
            autoGainControl?.release()
        } catch (_: Exception) {
        }
        autoGainControl = null
    }

    private fun configureCommunicationAudioMode() {
        previousAudioMode = audioManager.mode
        @Suppress("DEPRECATION")
        previousSpeakerphoneOn = audioManager.isSpeakerphoneOn

        val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attributes)
                .setAcceptsDelayedFocusGain(false)
                .build()
            focusRequest = req
            audioManager.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            audioManager.requestAudioFocus(
                null,
                AudioManager.STREAM_VOICE_CALL,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT,
            )
        }

        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val devices = audioManager.availableCommunicationDevices
            val hasExternalDevice = devices.any {
                it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                    it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                    it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
                    it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                    it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
            }
            if (!hasExternalDevice) {
                val speaker = devices.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                }
                if (speaker != null) {
                    audioManager.setCommunicationDevice(speaker)
                }
            }
        } else {
            val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            val hasExternalDevice = outputs.any {
                it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                    it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                    it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                    it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ||
                    (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                        it.type == AudioDeviceInfo.TYPE_USB_HEADSET)
            }
            @Suppress("DEPRECATION")
            audioManager.isSpeakerphoneOn = !hasExternalDevice
        }
    }

    private fun restoreAudioMode() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                audioManager.clearCommunicationDevice()
            } else {
                @Suppress("DEPRECATION")
                audioManager.isSpeakerphoneOn = previousSpeakerphoneOn
            }
            audioManager.mode = previousAudioMode

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
                focusRequest = null
            } else {
                @Suppress("DEPRECATION")
                audioManager.abandonAudioFocus(null)
            }
        } catch (e: Exception) {
            Log.w(TAG, "restoreAudioMode failed: ${e.message}")
        }
    }
}
