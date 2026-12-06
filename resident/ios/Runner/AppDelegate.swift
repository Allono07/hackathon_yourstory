import AVFoundation
import Flutter
import UIKit
import Firebase

@main
@objc class AppDelegate: FlutterAppDelegate {
  private let voiceAudio = VoiceDuplexAudio()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    FirebaseApp.configure()
    
    // Request notification permissions
    if #available(iOS 10.0, *) {
      UNUserNotificationCenter.current().delegate = self
      let authOptions: UNAuthorizationOptions = [.alert, .badge, .sound, .criticalAlert]
      UNUserNotificationCenter.current().requestAuthorization(
        options: authOptions,
        completionHandler: { _, _ in }
      )
    } else {
      let settings: UIUserNotificationSettings =
        UIUserNotificationSettings(types: [.alert, .badge, .sound], categories: nil)
      application.registerUserNotificationSettings(settings)
    }
    
    application.registerForRemoteNotifications()
    
    GeneratedPluginRegistrant.register(with: self)

    if let registrar = self.registrar(forPlugin: "VoiceDuplexAudio") {
      let methodChannel = FlutterMethodChannel(
        name: "com.example.resident_app/voice_audio",
        binaryMessenger: registrar.messenger()
      )
      let eventChannel = FlutterEventChannel(
        name: "com.example.resident_app/voice_audio_mic",
        binaryMessenger: registrar.messenger()
      )
      eventChannel.setStreamHandler(voiceAudio)
      methodChannel.setMethodCallHandler { [weak self] call, result in
        guard let self = self else {
          result(nil)
          return
        }
        switch call.method {
        case "start":
          do {
            try self.voiceAudio.start()
            result(true)
          } catch {
            result(
              FlutterError(
                code: "VOICE_START_ERROR",
                message: error.localizedDescription,
                details: nil
              )
            )
          }
        case "playPcm":
          if let args = call.arguments as? [String: Any],
             let typedData = args["bytes"] as? FlutterStandardTypedData {
            self.voiceAudio.playPcm(typedData.data)
          }
          result(true)
        case "flushPlayback":
          self.voiceAudio.flushPlayback()
          result(true)
        case "stop":
          self.voiceAudio.stop()
          result(true)
        default:
          result(FlutterMethodNotImplemented)
        }
      }
    }

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
  
  // Handle notification when app is in foreground
  override func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([[.banner, .badge, .sound]])
  }
}

private final class VoiceDuplexAudio: NSObject, FlutterStreamHandler {
  private var engine: AVAudioEngine?
  private var playerNode: AVAudioPlayerNode?
  private var playbackFormat: AVAudioFormat?
  private var converter: AVAudioConverter?
  private var eventSink: FlutterEventSink?
  private var running = false

  func onListen(withArguments arguments: Any?, eventSink events: @escaping FlutterEventSink) -> FlutterError? {
    self.eventSink = events
    return nil
  }

  func onCancel(withArguments arguments: Any?) -> FlutterError? {
    self.eventSink = nil
    return nil
  }

  func start() throws {
    if running { return }

    let session = AVAudioSession.sharedInstance()
    try session.setCategory(
      .playAndRecord,
      mode: .voiceChat,
      options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP]
    )
    try? session.setPreferredIOBufferDuration(0.02)
    try session.setActive(true)

    let engine = AVAudioEngine()
    let playerNode = AVAudioPlayerNode()
    let inputNode = engine.inputNode
    try inputNode.setVoiceProcessingEnabled(true)

    guard let playbackFormat = AVAudioFormat(
      commonFormat: .pcmFormatFloat32,
      sampleRate: 24000,
      channels: 1,
      interleaved: false
    ),
    let targetCaptureFormat = AVAudioFormat(
      commonFormat: .pcmFormatInt16,
      sampleRate: 16000,
      channels: 1,
      interleaved: true
    ) else {
      throw NSError(domain: "VoiceDuplexAudio", code: -1, userInfo: [NSLocalizedDescriptionKey: "Unsupported audio format"])
    }

    engine.attach(playerNode)
    engine.connect(playerNode, to: engine.mainMixerNode, format: playbackFormat)

    let inputFormat = inputNode.outputFormat(forBus: 0)
    guard let converter = AVAudioConverter(from: inputFormat, to: targetCaptureFormat) else {
      throw NSError(domain: "VoiceDuplexAudio", code: -2, userInfo: [NSLocalizedDescriptionKey: "Could not create audio converter"])
    }

    inputNode.installTap(onBus: 0, bufferSize: 1024, format: inputFormat) { [weak self] buffer, _ in
      guard let self = self, self.running else { return }
      let ratio = targetCaptureFormat.sampleRate / inputFormat.sampleRate
      let outCapacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 32
      guard let outBuffer = AVAudioPCMBuffer(pcmFormat: targetCaptureFormat, frameCapacity: outCapacity) else {
        return
      }
      var inputProvided = false
      var convError: NSError?
      let status = converter.convert(to: outBuffer, error: &convError) { _, outStatus in
        if inputProvided {
          outStatus.pointee = .noDataNow
          return nil
        }
        inputProvided = true
        outStatus.pointee = .haveData
        return buffer
      }
      guard status != .error, convError == nil, outBuffer.frameLength > 0,
            let channelData = outBuffer.int16ChannelData?[0] else {
        return
      }
      let byteCount = Int(outBuffer.frameLength) * 2
      let data = Data(bytes: channelData, count: byteCount)
      DispatchQueue.main.async {
        if self.running {
          self.eventSink?(FlutterStandardTypedData(bytes: data))
        }
      }
    }

    try engine.start()
    playerNode.play()

    self.engine = engine
    self.playerNode = playerNode
    self.playbackFormat = playbackFormat
    self.converter = converter
    self.running = true
  }

  func playPcm(_ data: Data) {
    guard running, let playerNode = playerNode, let format = playbackFormat else { return }
    let sampleCount = data.count / 2
    guard sampleCount > 0,
          let pcmBuffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(sampleCount)),
          let floatPtr = pcmBuffer.floatChannelData?[0] else {
      return
    }
    pcmBuffer.frameLength = AVAudioFrameCount(sampleCount)
    data.withUnsafeBytes { rawBuffer in
      let int16Ptr = rawBuffer.bindMemory(to: Int16.self)
      for i in 0..<sampleCount {
        floatPtr[i] = Float(Int16(littleEndian: int16Ptr[i])) / 32768.0
      }
    }
    playerNode.scheduleBuffer(pcmBuffer, completionHandler: nil)
  }

  func flushPlayback() {
    guard let playerNode = playerNode else { return }
    playerNode.stop()
    if running {
      playerNode.play()
    }
  }

  func stop() {
    if !running { return }
    running = false
    playerNode?.stop()
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    playerNode = nil
    engine = nil
    playbackFormat = nil
    converter = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
