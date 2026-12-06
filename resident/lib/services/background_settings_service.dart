import 'dart:io';
import 'package:flutter/services.dart';

class BackgroundSettingsStatus {
  final bool batteryOptimizationDisabled;
  final bool backgroundActivityAllowed;
  final bool fullScreenIntentAllowed;

  const BackgroundSettingsStatus({
    required this.batteryOptimizationDisabled,
    required this.backgroundActivityAllowed,
    required this.fullScreenIntentAllowed,
  });

  bool get needsAttention =>
      !batteryOptimizationDisabled ||
      !backgroundActivityAllowed ||
      !fullScreenIntentAllowed;
}

class BackgroundSettingsService {
  static const _channel = MethodChannel('com.example.resident_app/native');

  static Future<BackgroundSettingsStatus?> check() async {
    if (!Platform.isAndroid) return null;
    final result = await _channel.invokeMapMethod<String, dynamic>(
      'getBackgroundRestrictions',
    );
    if (result == null) return null;
    return BackgroundSettingsStatus(
      batteryOptimizationDisabled:
          result['batteryOptimizationDisabled'] == true,
      backgroundActivityAllowed: result['backgroundActivityAllowed'] == true,
      fullScreenIntentAllowed:
          await _channel.invokeMethod<bool>('checkFullScreenPermission') ??
          false,
    );
  }

  static Future<void> openBatterySettings() async {
    await _channel.invokeMethod<void>('openBatterySettings');
  }

  static Future<void> openBackgroundActivitySettings() async {
    await _channel.invokeMethod<void>('openBackgroundActivitySettings');
  }

  static Future<void> openFullScreenIntentSettings() async {
    await _channel.invokeMethod<void>('requestFullScreenPermission');
  }
}
