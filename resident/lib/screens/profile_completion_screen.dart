import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:geolocator/geolocator.dart';
import '../services/api_service.dart';

class ProfileCompletionScreen extends StatefulWidget {
  final Map<String, dynamic>? profile;
  final VoidCallback? onSaved;
  const ProfileCompletionScreen({super.key, this.profile, this.onSaved});
  @override
  State<ProfileCompletionScreen> createState() =>
      _ProfileCompletionScreenState();
}

class _ProfileCompletionScreenState extends State<ProfileCompletionScreen> {
  final _form = GlobalKey<FormState>();
  final _map = MapController();
  final Map<String, TextEditingController> _fields = {};
  LatLng? _point;
  bool _saving = false, _locating = false;
  String? _error;
  @override
  void initState() {
    super.initState();
    for (final key in [
      'name',
      'address',
      'locality',
      'street',
      'lane',
      'pincode',
    ]) {
      _fields[key] = TextEditingController(
        text: widget.profile?[key]?.toString() ?? '',
      );
    }
    final p = widget.profile;
    if (p?['latitude'] != null && p?['longitude'] != null) {
      _point = LatLng(
        (p!['latitude'] as num).toDouble(),
        (p['longitude'] as num).toDouble(),
      );
    }
  }

  @override
  void dispose() {
    for (final c in _fields.values) {
      c.dispose();
    }
    _map.dispose();
    super.dispose();
  }

  Future<void> _locate() async {
    setState(() {
      _locating = true;
      _error = null;
    });
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        if (!mounted) return;
        final openSettings = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Turn on location'),
            content: const Text(
              'Enable your phone’s location to find your home address. After enabling it, tap the location button again.',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Open settings'),
              ),
            ],
          ),
        );
        if (openSettings == true) await Geolocator.openLocationSettings();
        return;
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        throw Exception(
          'Location permission is unavailable. You can still choose your home on the map.',
        );
      }
      final pos = await Geolocator.getCurrentPosition().timeout(
        const Duration(seconds: 20),
      );
      if (!mounted) return;
      setState(() => _point = LatLng(pos.latitude, pos.longitude));
      _map.move(_point!, 16);
    } catch (e) {
      if (mounted) {
        setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    if (_point == null) {
      setState(() => _error = 'Tap the map to choose your collection point.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final response = await ApiService.request(
        widget.profile == null ? 'POST' : 'PATCH',
        '/api/me/profile',
        {
          for (final entry in _fields.entries)
            entry.key: entry.value.text.trim(),
          'latitude': _point!.latitude,
          'longitude': _point!.longitude,
        },
      );
      if (!mounted) return;
      if (widget.onSaved != null) {
        widget.onSaved!();
      } else {
        Navigator.pop(context, response['data']);
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        widget.profile == null
            ? 'Your collection address'
            : 'Edit your profile',
      ),
    ),
    body: SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Form(
          key: _form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Where should we remind you?',
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              const SizedBox(height: 8),
              const Text(
                'Choose your home or regular collection point. Your phone number is verified and stays linked to your account.',
              ),
              const SizedBox(height: 24),
              for (final entry in {
                'name': 'Full name',
                'address': 'House / building and address',
                'locality': 'Area / locality',
                'street': 'Street',
                'lane': 'Lane / cross (optional)',
                'pincode': 'PIN code',
              }.entries)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: TextFormField(
                    controller: _fields[entry.key],
                    enabled: !_saving,
                    maxLength: entry.key == 'name'
                        ? 120
                        : entry.key == 'pincode'
                        ? 6
                        : 200,
                    keyboardType: entry.key == 'pincode'
                        ? TextInputType.number
                        : TextInputType.text,
                    decoration: InputDecoration(
                      labelText: entry.value,
                      counterText: '',
                    ),
                    validator: (v) {
                      if (entry.key != 'lane' &&
                          (v == null || v.trim().isEmpty)) {
                        return 'Please enter ${entry.value.toLowerCase()}';
                      }
                      if (entry.key == 'pincode' &&
                          !RegExp(r'^\d{6}$').hasMatch(v ?? '')) {
                        return 'Enter a 6-digit PIN code';
                      }
                      return null;
                    },
                  ),
                ),
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Collection point',
                      style: TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                  TextButton.icon(
                    onPressed: _locating || _saving ? null : _locate,
                    icon: const Icon(Icons.my_location),
                    label: Text(_locating ? 'Locating…' : 'Use my location'),
                  ),
                ],
              ),
              const Text('Tap the map to move the pin to your home.'),
              const SizedBox(height: 12),
              SizedBox(
                height: 260,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(20),
                  child: FlutterMap(
                    mapController: _map,
                    options: MapOptions(
                      initialCenter: _point ?? const LatLng(12.9716, 77.5946),
                      initialZoom: _point == null ? 11 : 16,
                      onTap: (_, point) {
                        if (!_saving) setState(() => _point = point);
                      },
                    ),
                    children: [
                      TileLayer(
                        urlTemplate: const String.fromEnvironment(
                          'MAP_TILE_URL',
                          defaultValue:
                              'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                        ),
                        userAgentPackageName: 'com.example.resident_app',
                      ),
                      if (_point != null)
                        MarkerLayer(
                          markers: [
                            Marker(
                              point: _point!,
                              child: const Icon(
                                Icons.location_pin,
                                color: Colors.red,
                                size: 42,
                              ),
                            ),
                          ],
                        ),
                      const SimpleAttributionWidget(
                        source: Text('© OpenStreetMap contributors'),
                      ),
                    ],
                  ),
                ),
              ),
              if (_point != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    '${_point!.latitude.toStringAsFixed(5)}, ${_point!.longitude.toStringAsFixed(5)}',
                  ),
                ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 16),
                  child: Text(
                    _error!,
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                ),
              const SizedBox(height: 24),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  onPressed: _saving ? null : _save,
                  child: Text(_saving ? 'Saving…' : 'Save collection address'),
                ),
              ),
              const SizedBox(height: 24),
            ],
          ),
        ),
      ),
    ),
  );
}
