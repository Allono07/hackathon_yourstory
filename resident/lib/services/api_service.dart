import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

class ApiException implements Exception {
  final String message;
  final int status;
  ApiException(this.message, [this.status = 0]);
  @override
  String toString() => message;
}

class ApiService {
  static const baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://beta.trashbuddy.in',
  );
  static const _storage = FlutterSecureStorage();
  static const _sessionKey = 'trashbuddy_backend_session';
  static const _otpChallengeKey = 'trashbuddy_otp_challenge_id';
  static String? _otpChallengeId;

  static Future<String> _otpClientId() => installationId();
  static Map<String, dynamic>? _session;
  static Future<Map<String, dynamic>>? _refreshing;
  static final _authChanges = StreamController<String?>.broadcast();
  static Stream<String?> get authChanges => _authChanges.stream;
  static String? get currentUserId =>
      _session?['user'] is Map ? _session!['user']['id']?.toString() : null;
  static bool get isSignedIn => _session?['access_token'] != null;

  static Future<void> initialize() async {
    final saved = await _storage.read(key: _sessionKey);
    if (saved != null) {
      try {
        _session = jsonDecode(saved) as Map<String, dynamic>;
      } catch (_) {
        await _storage.delete(key: _sessionKey);
      }
    }
  }

  static Future<void> _saveSession(Map<String, dynamic> session) async {
    _session = session;
    await _storage.write(key: _sessionKey, value: jsonEncode(session));
    _authChanges.add(currentUserId);
  }

  static Future<void> clearSession() async {
    _session = null;
    await _storage.delete(key: _sessionKey);
    _authChanges.add(null);
  }

  static Future<Map<String, dynamic>> _decode(http.Response response) async {
    Map<String, dynamic> data = {};
    try {
      data = jsonDecode(response.body) as Map<String, dynamic>;
    } catch (_) {}
    if (response.statusCode >= 400) {
      throw ApiException(
        data['message']?.toString() ??
            data['msg']?.toString() ??
            'Unable to complete your request. Please try again.',
        response.statusCode,
      );
    }
    return data;
  }

  static Future<Map<String, dynamic>> _authPost(
    String path,
    Map<String, dynamic> body,
  ) async {
    try {
      final response = await http
          .post(
            Uri.parse('$baseUrl/auth/v1/$path'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 25));
      return _decode(response);
    } on ApiException {
      rethrow;
    } catch (_) {
      throw ApiException(
        'Could not connect. Check your connection and try again.',
      );
    }
  }

  static Future<Map<String, dynamic>> requestOtp(String phone) async {
    final prefs = await SharedPreferences.getInstance();
    final clientId = await _otpClientId();
    final data = await _authPost('otp', {
      'phone': phone,
      'clientType': 'resident_app',
      'clientId': clientId,
    });
    _otpChallengeId = data['challengeId']?.toString();
    if (_otpChallengeId != null) await prefs.setString(_otpChallengeKey, _otpChallengeId!);
    return data;
  }

  static Future<void> verifyOtp(String phone, String code, [String? challengeId]) async {
    final prefs = await SharedPreferences.getInstance();
    final clientId = await _otpClientId();
    final selectedChallenge = challengeId ?? _otpChallengeId ?? prefs.getString(_otpChallengeKey);
    final data = await _authPost('verify', {
      'phone': phone,
      'token': code,
      'type': 'sms',
      'clientId': clientId,
      if (selectedChallenge != null) 'challengeId': selectedChallenge,
    });
    _otpChallengeId = null;
    await prefs.remove(_otpChallengeKey);
    if (data['access_token'] == null || data['refresh_token'] == null) {
      throw ApiException('No session returned by backend.');
    }
    await _saveSession(data);
  }

  static Future<Map<String, dynamic>>? _refresh() {
    final current = _session;
    if (current == null || current['refresh_token'] == null) return null;
    return _refreshing ??=
        _authPost('token', {'refresh_token': current['refresh_token']})
            .then((data) async {
              await _saveSession(data);
              return data;
            })
            .catchError((error) async {
              if (error is ApiException &&
                  (error.status == 400 || error.status == 401)) {
                await clearSession();
              }
              throw error;
            })
            .whenComplete(() => _refreshing = null);
  }

  static Future<String> accessToken() async {
    var current = _session;
    if (current == null || current['access_token'] == null) {
      throw ApiException('Please sign in again.', 401);
    }
    final expiry = current['expires_at'];
    if (expiry is num &&
        expiry * 1000 < DateTime.now().millisecondsSinceEpoch + 30000) {
      current = await _refresh();
      if (current == null) throw ApiException('Please sign in again.', 401);
    }
    return current['access_token'].toString();
  }

  static Future<Map<String, dynamic>> request(
    String method,
    String path, [
    Map<String, dynamic>? body,
  ]) async {
    Future<Map<String, dynamic>> send(String token) async {
      final request = http.Request(method, Uri.parse('$baseUrl$path'));
      request.headers.addAll({
        'Authorization': 'Bearer $token',
        'Content-Type': 'application/json',
      });
      if (body != null) request.body = jsonEncode(body);
      final response = await http.Response.fromStream(
        await request.send().timeout(const Duration(seconds: 25)),
      ).timeout(const Duration(seconds: 25));
      return _decode(response);
    }

    try {
      final token = await accessToken();
      try {
        return await send(token);
      } on ApiException catch (error) {
        if (error.status != 401) rethrow;
        final updated = await _refresh();
        if (updated == null) rethrow;
        return send(updated['access_token'].toString());
      }
    } on ApiException {
      rethrow;
    } catch (_) {
      throw ApiException(
        'Could not connect. Check your connection and try again.',
      );
    }
  }

  static Future<void> logout() async {
    final current = _session;
    if (current != null) {
      try {
        final response = await http
            .post(
              Uri.parse('$baseUrl/auth/v1/logout'),
              headers: {
                'Authorization': 'Bearer ${current['access_token']}',
                'Content-Type': 'application/json',
              },
            )
            .timeout(const Duration(seconds: 15));
        if (response.statusCode >= 400 && response.statusCode != 401) {
          throw ApiException(
            'Could not sign out. Please retry.',
            response.statusCode,
          );
        }
      } finally {
        await clearSession();
      }
    } else {
      await clearSession();
    }
  }

  static Future<String?> supportWhatsapp() async {
    try {
      final response = await http
          .get(Uri.parse('$baseUrl/api/public/config'))
          .timeout(const Duration(seconds: 12));
      if (response.statusCode >= 400) return null;
      final data = jsonDecode(response.body) as Map<String, dynamic>;
      final number = (data['supportWhatsapp'] ?? '').toString().replaceAll(
        RegExp(r'\D'),
        '',
      );
      return number.isEmpty ? null : number;
    } catch (_) {
      return null;
    }
  }

  static Future<void> openSupport() async {
    final number = await supportWhatsapp();
    if (number == null) {
      throw ApiException('Support WhatsApp number is not configured yet.');
    }
    final uri = Uri.parse(
      'https://wa.me/$number?text=Hi%2C%20I%20need%20help%20with%20TrashBuddy.',
    );
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      throw ApiException('Could not open WhatsApp.');
    }
  }

  static Future<String> installationId() async {
    final prefs = await SharedPreferences.getInstance();
    final existing = prefs.getString('installation_id');
    if (existing != null) return existing;
    final random = Random.secure();
    final bytes = List.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    final h = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    final id =
        '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
    await prefs.setString('installation_id', id);
    return id;
  }
}
