import 'dart:io';

import 'package:geolocator/geolocator.dart';
import 'package:permission_handler/permission_handler.dart';

class LocationService {
  /// Requests foreground location only. Tracking is started by the rider from
  /// the visible home screen and then continued by the location foreground
  /// service, so Android's separate "Allow all the time" permission is not
  /// needed for an active session.
  static Future<bool> requestPermissions() async {
    final status = await Permission.location.request();
    return status.isGranted;
  }

  /// Android 13+ hides foreground-service notifications from the notification
  /// shade unless notification permission is granted. Ask before starting
  /// tracking so the rider can see the persistent tracking notification.
  static Future<bool> requestTrackingNotificationPermission() async {
    if (!Platform.isAndroid) return true;
    return (await Permission.notification.request()).isGranted;
  }

  static Future<void> openApplicationSettings() async {
    await openAppSettings();
  }

  static Future<bool> checkPermissions() async {
    return (await Permission.location.status).isGranted;
  }

  static Future<Position?> getCurrentLocation() async {
    try {
      bool serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) {
        return null;
      }

      LocationPermission permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
        if (permission == LocationPermission.denied) {
          return null;
        }
      }

      if (permission == LocationPermission.deniedForever) {
        return null;
      }

      return await Geolocator.getCurrentPosition(
        desiredAccuracy: LocationAccuracy.high,
      );
    } catch (e) {
      print('Error getting location: $e');
      return null;
    }
  }
}
