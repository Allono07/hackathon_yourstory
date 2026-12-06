import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class SessionExpired implements Exception {
  @override
  String toString() => 'Session expired. Please sign out and sign in again.';
}

enum RiderApiErrorKind { network, timeout, unauthorized, forbidden, server }

class RiderApiException implements Exception {
  const RiderApiException(
    this.message, {
    this.status = 0,
    this.kind = RiderApiErrorKind.server,
  });

  final String message;
  final int status;
  final RiderApiErrorKind kind;

  @override
  String toString() => message;
}

class AuthService {
  static const storage = FlutterSecureStorage();
  static const key = 'rider_session';
  static const otpClientKey = 'installation_id';
  static const otpChallengeKey = 'trashbuddy_otp_challenge_id';
  static String? _otpChallengeId;

  static Future<String> _otpClientId() async {
    final prefs = await SharedPreferences.getInstance();
    var id = prefs.getString(otpClientKey);
    if (id == null) {
      const chars =
          'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
      final random = Random.secure();
      id = List.generate(32, (_) => chars[random.nextInt(chars.length)]).join();
      await prefs.setString(otpClientKey, id);
    }
    return id;
  }

  static Future<String> baseUrl() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    return (prefs.getString('backend_url') ??
            const String.fromEnvironment(
              'API_BASE_URL',
              defaultValue: 'https://beta.trashbuddy.in',
            ))
        .replaceAll(RegExp(r'/+$'), '');
  }

  static Future<Map<String, dynamic>?> session() async {
    final value = await storage.read(key: key);
    return value == null ? null : jsonDecode(value) as Map<String, dynamic>;
  }

  static Future<Map<String, dynamic>> auth(
    String path,
    Map<String, dynamic> body,
  ) async {
    final response = await http
        .post(
          Uri.parse('${await baseUrl()}/auth/v1/$path'),
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode(body),
        )
        .timeout(const Duration(seconds: 25));
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode >= 400)
      throw Exception(
        data['message'] ?? data['msg'] ?? 'Sign in failed. Please try again.',
      );
    return data;
  }

  static Future<Map<String, dynamic>> requestOtp(String phone) async {
    final prefs = await SharedPreferences.getInstance();
    final data = await auth('otp', {
      'phone': phone,
      'clientType': 'rider_app',
      'clientId': await _otpClientId(),
    });
    _otpChallengeId = data['challengeId']?.toString();
    if (_otpChallengeId != null)
      await prefs.setString(otpChallengeKey, _otpChallengeId!);
    return data;
  }

  static Future<String?> supportWhatsapp() async {
    final response = await http
        .get(Uri.parse('${await baseUrl()}/api/public/config'))
        .timeout(const Duration(seconds: 12));
    if (response.statusCode >= 400) return null;
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    final contact = (data['supportWhatsapp'] ?? '').toString().replaceAll(
      RegExp(r'\D'),
      '',
    );
    return contact.isEmpty ? null : contact;
  }

  static Future<void> verify(
    String phone,
    String otp, [
    String? challengeId,
  ]) async {
    final prefs = await SharedPreferences.getInstance();
    final selectedChallenge =
        challengeId ?? _otpChallengeId ?? prefs.getString(otpChallengeKey);
    final data = await auth('verify', {
      'phone': phone,
      'token': otp,
      'type': 'sms',
      'clientType': 'rider_app',
      'clientId': await _otpClientId(),
      if (selectedChallenge != null) 'challengeId': selectedChallenge,
    });
    _otpChallengeId = null;
    await prefs.remove(otpChallengeKey);
    if (data['access_token'] == null)
      throw Exception('No session returned by backend');
    data['backend_url'] = await baseUrl();
    await storage.write(key: key, value: jsonEncode(data));
  }

  static Future<Map<String, dynamic>>? _refreshing;

  static Future<Map<String, dynamic>> _refresh(Map<String, dynamic> current) {
    return _refreshing ??= _performRefresh(
      current,
    ).whenComplete(() => _refreshing = null);
  }

  static Future<Map<String, dynamic>> _performRefresh(
    Map<String, dynamic> current,
  ) async {
    final response = await http
        .post(
          Uri.parse(
            '${current['backend_url']}/auth/v1/token?grant_type=refresh_token',
          ),
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({'refresh_token': current['refresh_token']}),
        )
        .timeout(const Duration(seconds: 25));
    if (response.statusCode == 400 || response.statusCode == 401)
      throw SessionExpired();
    if (response.statusCode >= 400)
      throw Exception('Could not renew session. Please retry.');
    final updated = jsonDecode(response.body) as Map<String, dynamic>;
    if (updated['access_token'] == null || updated['refresh_token'] == null) {
      throw Exception('Invalid session response. Please retry.');
    }
    updated['backend_url'] = current['backend_url'];
    await storage.write(key: key, value: jsonEncode(updated));
    return updated;
  }

  static Future<http.Response> post(
    String url,
    Map<String, dynamic> body,
  ) async {
    var current = await session();
    if (current == null) throw Exception('Please sign in again.');
    if (!url.startsWith('${current['backend_url']}/api/')) {
      throw Exception('Backend changed. Sign out and sign in again.');
    }
    Future<http.Response> send(Map<String, dynamic> credentials) => http
        .post(
          Uri.parse(url),
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ${credentials['access_token']}',
          },
          body: jsonEncode(body),
        )
        .timeout(const Duration(seconds: 15));
    final response = await send(current);
    if (response.statusCode != 401) return response;
    if (current['refresh_token'] == null) return response;
    current = await _refresh(current);
    return send(current);
  }

  static Future<Map<String, dynamic>> request(
    String method,
    String path, [
    Map<String, dynamic>? body,
  ]) async {
    var current = await session();
    if (current == null || current['access_token'] == null) {
      throw SessionExpired();
    }
    final backendBase = (current['backend_url']?.toString() ?? await baseUrl())
        .replaceAll(RegExp(r'/+$'), '');
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    if (!normalizedPath.startsWith('/api/')) {
      throw const RiderApiException(
        'Invalid API request.',
        kind: RiderApiErrorKind.server,
      );
    }

    final expiry = current['expires_at'];
    if (current['refresh_token'] != null &&
        expiry is num &&
        expiry * 1000 < DateTime.now().millisecondsSinceEpoch + 30000) {
      current = await _refresh(current);
    }

    Future<http.Response> send(Map<String, dynamic> credentials) async {
      final request = http.Request(
        method,
        Uri.parse('$backendBase$normalizedPath'),
      );
      request.headers.addAll({
        'Authorization': 'Bearer ${credentials['access_token']}',
        'Content-Type': 'application/json',
      });
      if (body != null) {
        request.body = jsonEncode(body);
      }
      return http.Response.fromStream(
        await request.send().timeout(const Duration(seconds: 25)),
      ).timeout(const Duration(seconds: 25));
    }

    try {
      var response = await send(current);
      if (response.statusCode == 401 && current['refresh_token'] != null) {
        current = await _refresh(current);
        response = await send(current);
      }
      if (response.statusCode == 401) {
        throw SessionExpired();
      }
      Map<String, dynamic> decoded = {};
      if (response.body.isNotEmpty) {
        try {
          final parsed = jsonDecode(response.body);
          if (parsed is Map<String, dynamic>) {
            decoded = parsed;
          }
        } catch (_) {}
      }
      if (response.statusCode >= 400) {
        final msg =
            decoded['message']?.toString() ??
            decoded['msg']?.toString() ??
            'Unable to complete your request. Please try again.';
        throw RiderApiException(
          msg,
          status: response.statusCode,
          kind: response.statusCode == 403
              ? RiderApiErrorKind.forbidden
              : RiderApiErrorKind.server,
        );
      }
      return decoded;
    } on SessionExpired {
      rethrow;
    } on RiderApiException {
      rethrow;
    } on TimeoutException {
      throw const RiderApiException(
        'The server took too long to respond. Please try again.',
        kind: RiderApiErrorKind.timeout,
      );
    } on SocketException {
      throw const RiderApiException(
        'No internet connection. Check your mobile data or Wi-Fi and try again.',
        kind: RiderApiErrorKind.network,
      );
    } on http.ClientException {
      throw const RiderApiException(
        'Could not reach the TrashBuddy server. Check your connection and try again.',
        kind: RiderApiErrorKind.network,
      );
    } catch (_) {
      throw const RiderApiException(
        'Something went wrong communicating with TrashBuddy. Please try again.',
        kind: RiderApiErrorKind.server,
      );
    }
  }

  static Future<void> logout() async {
    var current = await session();
    if (current != null) {
      final expiry = current['expires_at'];
      if (current['refresh_token'] != null &&
          (expiry is! num ||
              expiry * 1000 <= DateTime.now().millisecondsSinceEpoch + 30000)) {
        try {
          current = await _refresh(current);
        } on SessionExpired {
          await storage.delete(key: key);
          return;
        }
      }
      final response = await http
          .post(
            Uri.parse('${current['backend_url']}/auth/v1/logout'),
            headers: {
              'Authorization': 'Bearer ${current['access_token']}',
              'Content-Type': 'application/json',
            },
          )
          .timeout(const Duration(seconds: 15));
      if (response.statusCode >= 400 && response.statusCode != 401)
        throw Exception('Could not sign out. Please retry.');
    }
    await storage.delete(key: key);
  }
}
