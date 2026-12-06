import 'dart:convert';
import 'dart:math';
import 'dart:ui';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'auth_service.dart';

const _installationKey = 'installation_id';
const _deviceSecretKey = 'rider_presence_device_secret';
const _deviceSecretStorage = FlutterSecureStorage();

class RiderPushService {
  RiderPushService._();

  static bool _ready = false;
  static bool _pushSuppressed = false;
  static bool get isReady => _ready;
  static Stream<String>? _tokenRefresh;

  static Future<void> initialize() async {
    try {
      await Firebase.initializeApp();
      _ready = true;
      FirebaseMessaging.onBackgroundMessage(riderFirebaseBackgroundHandler);
      FirebaseMessaging.onMessage.listen(
        (message) => _acknowledge(message.data),
      );
      _tokenRefresh = FirebaseMessaging.instance.onTokenRefresh;
      _tokenRefresh!.listen((token) {
        if (!_pushSuppressed) _registerCurrentInstallation(token: token);
      });
    } catch (error) {
      // Firebase setup is optional until the project's app config is added.
      debugPrint('Rider push is not configured: $error');
    }
  }

  static Future<void> registerCurrentInstallation({String? token}) async {
    _pushSuppressed = false;
    await _registerCurrentInstallation(token: token);
  }

  static Future<void> _registerCurrentInstallation({String? token}) async {
    if (!_ready || _pushSuppressed) return;
    try {
      final session = await AuthService.session();
      if (session == null) return;
      final prefs = await SharedPreferences.getInstance();
      if ((prefs.getString('driver_id') ?? '').isEmpty) return;
      final fcmToken = token ?? await FirebaseMessaging.instance.getToken();
      if (fcmToken == null || fcmToken.isEmpty) return;
      final installationId = await _installationId(prefs);
      final deviceSecret = await _deviceSecret();
      final response = await AuthService.post(
        '${await AuthService.baseUrl()}/api/location/device',
        {
          'installationId': installationId,
          'deviceSecret': deviceSecret,
          'fcmToken': fcmToken,
          'platform': defaultTargetPlatform == TargetPlatform.iOS
              ? 'ios'
              : 'android',
        },
      );
      if (response.statusCode >= 400) {
        debugPrint(
          'Rider push registration failed: ${response.statusCode} ${response.body}',
        );
      }
    } catch (error) {
      // Push registration must never block sign-in or location tracking.
      debugPrint('Could not register rider push token: $error');
    }
  }

  static Future<void> unregisterCurrentInstallation() async {
    if (!_ready) return;
    final session = await AuthService.session();
    if (session == null) return;
    _pushSuppressed = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final installationId = await _installationId(prefs);
      final response = await AuthService.post(
        '${await AuthService.baseUrl()}/api/location/device/unregister',
        {'installationId': installationId},
      );
      if (response.statusCode >= 400) {
        throw Exception('Could not unregister this device push token');
      }
      // Clear the local FCM registration only after the backend has unbound it.
      await FirebaseMessaging.instance.deleteToken();
    } catch (_) {
      _pushSuppressed = false;
      rethrow;
    }
  }

  static Future<String> _installationId(SharedPreferences prefs) async {
    var id = prefs.getString(_installationKey);
    if (id == null || id.length < 16) {
      const alphabet =
          'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
      final random = Random.secure();
      id = List.generate(
        32,
        (_) => alphabet[random.nextInt(alphabet.length)],
      ).join();
      await prefs.setString(_installationKey, id);
    }
    return id;
  }

  static Future<String> _deviceSecret() async {
    var secret = await _deviceSecretStorage.read(key: _deviceSecretKey);
    if (secret == null || secret.length < 32) {
      const alphabet =
          'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
      final random = Random.secure();
      secret = List.generate(
        48,
        (_) => alphabet[random.nextInt(alphabet.length)],
      ).join();
      await _deviceSecretStorage.write(key: _deviceSecretKey, value: secret);
    }
    return secret;
  }

  static Future<void> _acknowledge(Map<String, dynamic> data) async {
    if (data['type'] != 'rider_presence_ping') return;
    await _sendAcknowledgement(data);
  }
}

@pragma('vm:entry-point')
Future<void> riderFirebaseBackgroundHandler(RemoteMessage message) async {
  WidgetsFlutterBinding.ensureInitialized();
  DartPluginRegistrant.ensureInitialized();
  try {
    await Firebase.initializeApp();
    if (message.data['type'] == 'rider_presence_ping') {
      await _sendAcknowledgement(message.data);
    }
  } catch (error) {
    debugPrint('Rider background push handler failed: $error');
  }
}

Future<void> _sendAcknowledgement(Map<String, dynamic> data) async {
  final installationId = data['installationId']?.toString() ?? '';
  final pingId = data['pingId']?.toString() ?? '';
  if (installationId.isEmpty || pingId.isEmpty) return;
  try {
    final deviceSecret = await _deviceSecretStorage.read(key: _deviceSecretKey);
    if (deviceSecret == null || deviceSecret.isEmpty) return;
    final response = await http
        .post(
          Uri.parse('${await AuthService.baseUrl()}/api/location/presence/ack'),
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({
            'installationId': installationId,
            'pingId': pingId,
            'deviceSecret': deviceSecret,
          }),
        )
        .timeout(const Duration(seconds: 12));
    if (response.statusCode >= 400) {
      debugPrint(
        'Rider presence acknowledgement failed: ${response.statusCode}',
      );
    }
  } catch (error) {
    debugPrint('Could not acknowledge rider presence ping: $error');
  }
}
