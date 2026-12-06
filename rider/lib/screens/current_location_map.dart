import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';

class CurrentLocationMap extends StatefulWidget {
  const CurrentLocationMap({super.key});
  @override
  State<CurrentLocationMap> createState() => _CurrentLocationMapState();
}

class _CurrentLocationMapState extends State<CurrentLocationMap>
    with WidgetsBindingObserver {
  Position? _position;
  String? _message;
  bool _loading = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final animation = ModalRoute.of(context)?.animation;
      if (animation != null && animation.status != AnimationStatus.completed) {
        void onStatus(AnimationStatus status) {
          if (status == AnimationStatus.completed) {
            animation.removeStatusListener(onStatus);
            if (mounted) _locate();
          }
        }

        animation.addStatusListener(onStatus);
      } else if (mounted) {
        _locate();
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _locate();
  }

  Future<void> _locate() async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _position = null;
      _message = null;
    });
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        throw Exception('Turn on location to see your current position.');
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied)
        permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.deniedForever ||
          permission == LocationPermission.denied) {
        throw Exception(
          'Allow location access in app settings to view the map.',
        );
      }
      final position = await Geolocator.getCurrentPosition().timeout(
        const Duration(seconds: 15),
      );
      if (mounted) setState(() => _position = position);
    } catch (e) {
      if (mounted)
        setState(() => _message = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = _position;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                'Your current location',
                style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
              ),
            ),
            IconButton(
              tooltip: 'Refresh location',
              onPressed: _loading ? null : _locate,
              icon: const Icon(Icons.my_location),
            ),
          ],
        ),
        if (_loading)
          const SizedBox(
            height: 120,
            child: Center(child: CircularProgressIndicator()),
          )
        else if (p != null)
          ClipRRect(
            borderRadius: BorderRadius.circular(20),
            child: SizedBox(
              height: 220,
              child: FlutterMap(
                key: ValueKey('${p.latitude},${p.longitude}'),
                options: MapOptions(
                  initialCenter: LatLng(p.latitude, p.longitude),
                  initialZoom: 15,
                ),
                children: [
                  TileLayer(
                    urlTemplate:
                        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                    userAgentPackageName: 'com.example.driver_tracking_app',
                  ),
                  MarkerLayer(
                    markers: [
                      Marker(
                        point: LatLng(p.latitude, p.longitude),
                        child: const Icon(
                          Icons.location_on,
                          color: Colors.red,
                          size: 38,
                        ),
                      ),
                    ],
                  ),
                  const Align(
                    alignment: Alignment.bottomLeft,
                    child: ColoredBox(
                      color: Colors.white,
                      child: Text(
                        '© OpenStreetMap contributors',
                        style: TextStyle(fontSize: 10, color: Colors.black),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          )
        else ...[
          Text(_message ?? 'Location unavailable'),
          Wrap(
            children: [
              TextButton(
                onPressed: Geolocator.openLocationSettings,
                child: const Text('Location settings'),
              ),
              TextButton(
                onPressed: Geolocator.openAppSettings,
                child: const Text('App permissions'),
              ),
            ],
          ),
        ],
      ],
    );
  }
}
