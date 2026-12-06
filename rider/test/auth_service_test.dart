import 'dart:convert';
import 'dart:io';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:driver_tracking_app/services/auth_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Backend verification supplies the token for update and stop', () async {
    HttpOverrides.global = null;
    FlutterSecureStorage.setMockInitialValues({});
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final base = 'http://127.0.0.1:${server.port}';
    SharedPreferences.setMockInitialValues({'backend_url': base});
    final paths = <String>[];
    server.listen((request) async {
      paths.add(request.uri.path);
      final body = jsonDecode(await utf8.decoder.bind(request).join());
      request.response.headers.contentType = ContentType.json;
      if (request.uri.path == '/auth/v1/verify') {
        expect(body['token'], '1122');
        request.response.write(jsonEncode({'access_token': 'backend-token'}));
      } else {
        if (request.uri.path.startsWith('/api/')) {
          expect(request.headers.value('Authorization'), 'Bearer backend-token');
          expect(body['driverId'], 'rider-1');
        }
        request.response.write('{}');
      }
      await request.response.close();
    });
    try {
      await AuthService.requestOtp('+919999999999');
      await AuthService.verify('+919999999999', '1122');
      for (final action in ['update', 'stop']) {
        expect((await AuthService.post('$base/api/location/$action', {'driverId': 'rider-1'})).statusCode, 200);
      }
      await expectLater(AuthService.post('https://other.example/api/location/update', {}), throwsException);
      expect(paths, ['/auth/v1/otp', '/auth/v1/verify', '/api/location/update', '/api/location/stop']);
    } finally { await server.close(force: true); }
  });
}
