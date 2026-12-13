import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'api_service.dart';
import 'notification_center_service.dart';

class FCMService {
  static const platform = MethodChannel('com.example.resident_app/native');
  static bool loggingOut = false;
  static Future<bool> sync({bool requestPermission = false}) async {
    if (loggingOut || !ApiService.isSignedIn) return false;
    try {
      final permission = requestPermission
          ? await Permission.notification.request()
          : await Permission.notification.status;
      String? token;
      try {
        token = await platform.invokeMethod<String>('getFCMToken');
      } on MissingPluginException {
        /* Native FCM currently Android-only. */
      }
      if (loggingOut) return false;
      await ApiService.request(
        'PUT',
        '/api/me/devices/${await ApiService.installationId()}',
        {
          'fcmToken': token,
          'pushEnabled': permission.isGranted && token != null,
        },
      );
      if (loggingOut || !ApiService.isSignedIn) {
        return false;
      }
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool('notifications_session_active', true);
      return true;
    } catch (_) {
      return false;
    }
  }

  static Future<void> logout() async {
    loggingOut = true;
    try {
      // Confirm revocation before dropping credentials; offline logout stays retryable.
      await ApiService.request('POST', '/api/me/logout');
      final nativePrefs = await SharedPreferences.getInstance();
      await nativePrefs.setBool('notifications_session_active', false);
      try {
        await platform.invokeMethod('stopAlertService');
      } catch (_) {}
      final prefs = await SharedPreferences.getInstance();
      await Future.wait([
        for (final key in [
          'userId',
          'username',
          'phoneNumber',
          'location_id',
          'isLoggedIn',
          'fcm_token',
          'last_sent_fcm_token',
          'sync_logs',
          NotificationCenterService.historyKey,
          NotificationCenterService.lastSeenKey,
          NotificationCenterService.dismissedIdsKey,
          NotificationCenterService.clearedAtKey,
        ])
          prefs.remove(key),
      ]);
      NotificationCenterService.instance.resetUnread();
      await ApiService.logout();
    } finally {
      loggingOut = false;
    }
  }
}
