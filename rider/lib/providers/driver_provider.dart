import 'package:flutter/material.dart';
import 'dart:convert';
import '../services/auth_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

class DriverProvider extends ChangeNotifier {
  String _driverId = '';
  String _backendUrl = 'https://beta.trashbuddy.in';
  bool _isTracking = false;
  bool _isLoggedIn = false;
  Map<String, dynamic>? _currentLocation;

  String get driverId => _driverId;
  String get backendUrl => _backendUrl;
  bool get isTracking => _isTracking;
  bool get isLoggedIn => _isLoggedIn;
  Map<String, dynamic>? get currentLocation => _currentLocation;

  late final Future<void> ready;
  DriverProvider() {
    ready = _loadSettings();
  }

  Future<void> _loadSettings() async {
    final prefs = await SharedPreferences.getInstance();
    _driverId = prefs.getString('driver_id') ?? '';
    _backendUrl =
        prefs.getString('backend_url') ?? 'https://beta.trashbuddy.in';
    _isLoggedIn = prefs.getBool('is_logged_in') ?? false;
    notifyListeners();
  }

  Future<void> restoreAssignedRider() async {
    await ready;
    final response = await AuthService.post(
      '${await AuthService.baseUrl()}/api/location/identity',
      {},
    );
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode != 200) {
      throw Exception(
        data['message'] ?? 'No enabled rider is assigned to this phone number.',
      );
    }
    await setDriverId(data['data']['id'].toString());
  }

  Future<void> setLoggedIn(bool value) async {
    _isLoggedIn = value;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('is_logged_in', value);
    notifyListeners();
  }

  Future<void> setDriverId(String id) async {
    _driverId = id;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('driver_id', id);
    notifyListeners();
  }

  Future<void> setBackendUrl(String url) async {
    _backendUrl = url;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('backend_url', url);
    notifyListeners();
  }

  void setTracking(bool value) {
    _isTracking = value;
    notifyListeners();
  }

  void updateLocation(Map<String, dynamic> location) {
    _currentLocation = location;
    notifyListeners();
  }
}
