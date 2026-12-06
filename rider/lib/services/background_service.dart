// lib/services/background_service.dart
import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:flutter_background_service/flutter_background_service.dart';
import 'package:flutter_background_service_android/flutter_background_service_android.dart';
import 'package:geolocator/geolocator.dart';
import 'auth_service.dart';
import 'dart:ui';
import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';

Future<void> initializeService() async {
  final service = FlutterBackgroundService();

  await service.configure(
    androidConfiguration: AndroidConfiguration(
      onStart: onStart,
      autoStart: false,
      autoStartOnBoot: false,
      isForegroundMode: true,
      notificationChannelId: 'rider_pinging_channel',
      initialNotificationTitle: 'Rider Ping',
      initialNotificationContent: 'Tracking your location',
      foregroundServiceNotificationId: 888,
    ),
    iosConfiguration: IosConfiguration(
      autoStart: false,
      onForeground: onStart,
      onBackground: onIosBackground,
    ),
  );
}

/// Finish any previous tracking session before a new login replaces credentials.
Future<void> pauseTrackingForLogin() async {
  final service = FlutterBackgroundService();
  if (!await service.isRunning()) return;
  service.invoke('stopService');
  final deadline = DateTime.now().add(const Duration(seconds: 45));
  while (await service.isRunning()) {
    if (DateTime.now().isAfter(deadline)) {
      throw Exception(
        'Previous tracking is still stopping. Please try signing in again.',
      );
    }
    await Future<void>.delayed(const Duration(milliseconds: 200));
  }
}

@pragma('vm:entry-point')
Future<bool> onIosBackground(ServiceInstance service) async {
  WidgetsFlutterBinding.ensureInitialized();
  return true;
}

@pragma('vm:entry-point')
void onStart(ServiceInstance service) async {
  DartPluginRegistrant.ensureInitialized();
  // If your background isolate requires plugin registration, add
  // a generated `dart_plugin_registrant.dart` file and call
  // `DartPluginRegistrant.ensureInitialized();` here.

  if (service is AndroidServiceInstance) {
    service.on('setAsForeground').listen((event) {
      service.setAsForegroundService();
    });

    service.on('setAsBackground').listen((event) {
      service.setAsBackgroundService();
    });
  }

  Timer? _periodicTimer;
  double? _lastLatitude;
  double? _lastLongitude;
  bool sending = false;
  bool stopping = false;

  service.on('stopService').listen((event) async {
    // When the service is requested to stop, send a final 'stop' message to
    // the backend (so the server knows this driver went offline), cancel the
    // location timer, then stop the service.
    stopping = true;
    _periodicTimer?.cancel();
    // A location request can remain pending after the user disables system
    // location. Drain any in-flight request for a bounded time so stopping the
    // service never depends on a fresh GPS fix.
    final drainDeadline = DateTime.now().add(const Duration(seconds: 18));
    while (sending && DateTime.now().isBefore(drainDeadline)) {
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      final driverId = prefs.getString('driver_id') ?? 'driver_001';
      final backendUrl = await AuthService.baseUrl();

      final stopResult = await sendStopToBackend(
        driverId: driverId,
        backendUrl: backendUrl,
      );
      try {
        service.invoke('backendResponse', stopResult);
      } catch (e) {
        print('Failed to invoke backendResponse for stop: $e');
      }
    } catch (e) {
      print('Error sending stop to backend: $e');
    }

    _periodicTimer?.cancel();
    service.stopSelf();
  });

  // Get driver ID from shared preferences
  final prefs = await SharedPreferences.getInstance();
  final driverId = prefs.getString('driver_id') ?? 'driver_001';
  final backendUrl =
      prefs.getString('backend_url') ?? 'https://beta.trashbuddy.in';

  // Track location every 4 seconds
  _periodicTimer = Timer.periodic(const Duration(seconds: 4), (timer) async {
    // Don't call platform methods that might not be registered in the
    // background isolate (they can throw MissingPluginException). Instead
    // rely on the lifecycle events (like 'stopService') to cancel the timer
    // and assume the service is running while this code executes.
    if (sending || stopping) return;
    sending = true;
    try {
      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 8),
        ),
      );
      // Stop was requested while GPS was waiting. Do not send a late update.
      if (stopping) return;

      // Only send if location has changed (distance > 5 meters)
      if (_lastLatitude != null && _lastLongitude != null) {
        double distance = Geolocator.distanceBetween(
          _lastLatitude!,
          _lastLongitude!,
          position.latitude,
          position.longitude,
        );
        if (distance < 3.0) {
          return; // Skip update if movement is insignificant
        }
      }

      // Send location to backend
      final backendResult = await sendLocationToBackend(
        driverId: driverId,
        latitude: position.latitude,
        longitude: position.longitude,
        speed: position.speed,
        heading: position.heading,
        backendUrl: backendUrl,
      );

      if (backendResult['status'] == 200) {
        _lastLatitude = position.latitude;
        _lastLongitude = position.longitude;
      }
      // Forward backend response to the main isolate/UI so we can show a toast
      try {
        service.invoke('backendResponse', backendResult);
      } catch (e) {
        print('Failed to invoke backendResponse: $e');
      }

      if (backendResult['status'] == 401 || backendResult['status'] == 403) {
        _periodicTimer?.cancel();
        await service.stopSelf();
        return;
      }

      // Update notification
      if (service is AndroidServiceInstance) {
        service.setForegroundNotificationInfo(
          title: 'Driver Tracking Active',
          content:
              'Lat: ${position.latitude.toStringAsFixed(6)}, '
              'Lng: ${position.longitude.toStringAsFixed(6)}',
        );
      }

      service.invoke('update', {
        'latitude': position.latitude,
        'longitude': position.longitude,
        'timestamp': DateTime.now().toIso8601String(),
      });
    } catch (e, st) {
      // Log the stack for easier debugging
      print('Error in background location timer: $e');
      print(st);
    } finally {
      sending = false;
    }
  });
}

/// Notify backend that the driver stopped tracking.
Future<Map<String, dynamic>> sendStopToBackend({
  required String driverId,
  required String backendUrl,
}) async {
  try {
    final response = await AuthService.post('$backendUrl/api/location/stop', {
      'driverId': driverId,
      'timestamp': DateTime.now().toIso8601String(),
    });

    print('POST ${Uri.parse('$backendUrl/api/location/stop')}');
    print('Stop request body: ' + jsonEncode({'driverId': driverId}));
    print('Stop response status: ${response.statusCode}');
    print('Stop response body: ${response.body}');

    return {
      'endpoint': '/api/location/stop',
      'status': response.statusCode,
      'body': response.body,
      'driverId': driverId,
    };
  } catch (e) {
    print('Error sending stop to backend: $e');
    return {
      'endpoint': '/api/location/stop',
      'status': -1,
      'body': e.toString(),
      'driverId': driverId,
    };
  }
}

Future<Map<String, dynamic>> sendLocationToBackend({
  required String driverId,
  required double latitude,
  required double longitude,
  required double speed,
  required double heading,
  required String backendUrl,
}) async {
  try {
    final response = await AuthService.post('$backendUrl/api/location/update', {
      'driverId': driverId,
      'latitude': latitude,
      'longitude': longitude,
      'speed': speed,
      'heading': heading,
      'timestamp': DateTime.now().toIso8601String(),
    });

    // Helpful logs to verify the backend is receiving the request
    print('POST ${Uri.parse('$backendUrl/api/location/update')}');
    print(
      'Request body: ' +
          jsonEncode({
            'driverId': driverId,
            'latitude': latitude,
            'longitude': longitude,
            'speed': speed,
            'heading': heading,
            'timestamp': DateTime.now().toIso8601String(),
          }),
    );

    print('Response status: ${response.statusCode}');
    print('Response body: ${response.body}');

    if (response.statusCode == 200) {
      print('Location sent successfully');
    } else {
      print('Failed to send location: ${response.statusCode}');
    }

    return {
      'endpoint': '/api/location/update',
      'status': response.statusCode,
      'body': response.body,
      'driverId': driverId,
      'latitude': latitude,
      'longitude': longitude,
    };
  } catch (e) {
    print('Error sending location: $e');
    return {
      'endpoint': '/api/location/update',
      'status': -1,
      'body': e.toString(),
      'driverId': driverId,
      'latitude': latitude,
      'longitude': longitude,
    };
  }
}
