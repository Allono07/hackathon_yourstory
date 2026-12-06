import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../services/socket_service.dart';

class DriversMapScreen extends StatefulWidget {
  final double? homeLatitude, homeLongitude;
  const DriversMapScreen({super.key, this.homeLatitude, this.homeLongitude});
  @override
  State<DriversMapScreen> createState() => _DriversMapScreenState();
}

class _DriversMapScreenState extends State<DriversMapScreen> {
  final _service = SocketService();
  final _map = MapController();
  StreamSubscription? _states, _status;
  List<Map<String, dynamic>> _riders = [];
  static const _liveRiderRadiusMeters = 3000.0;
  String _connection = 'Connecting to live updates…';
  @override
  void initState() {
    super.initState();
    _states = _service.states.stream.listen((data) {
      if (mounted) setState(() => _riders = data);
    });
    _status = _service.status.stream.listen((text) {
      if (mounted) setState(() => _connection = text);
    });
    _service.connect();
  }

  @override
  void dispose() {
    _states?.cancel();
    _status?.cancel();
    _service.dispose();
    _map.dispose();
    super.dispose();
  }

  LatLng get home =>
      LatLng(widget.homeLatitude ?? 12.9716, widget.homeLongitude ?? 77.5946);

  List<Map<String, dynamic>> get _nearbyRiders => _riders.where((rider) {
    final latitude = rider['latitude'];
    final longitude = rider['longitude'];
    if (latitude is! num || longitude is! num) return false;
    final point = LatLng(latitude.toDouble(), longitude.toDouble());
    return const Distance().as(LengthUnit.Meter, home, point) <=
        _liveRiderRadiusMeters;
  }).toList(growable: false);

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final connected = _connection == 'Live updates connected';
    final nearbyRiders = _nearbyRiders;

    return Scaffold(
      backgroundColor: theme.scaffoldBackgroundColor,
      appBar: AppBar(
        title: const Text(
          'Live collection',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
        backgroundColor: const Color(0xFF195C20),
        foregroundColor: Colors.white,
        actions: [
          IconButton(
            tooltip: 'Reconnect',
            onPressed: () {
              setState(() => _connection = 'Connecting…');
              _service.connect();
            },
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
              child: _buildConnectionSummary(
                connected,
                colors,
                nearbyRiders.length,
              ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(22),
                  child: Stack(
                    children: [
                      FlutterMap(
                        mapController: _map,
                        options: MapOptions(
                          initialCenter: home,
                          initialZoom: 14,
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
                          MarkerLayer(
                            markers: [
                              Marker(
                                point: home,
                                width: 42,
                                height: 42,
                                child: const Tooltip(
                                  message: 'Your collection point',
                                  child: Icon(
                                    Icons.home_rounded,
                                    color: Color(0xFF218838),
                                    size: 34,
                                  ),
                                ),
                              ),
                              for (final rider in nearbyRiders)
                                Marker(
                                  point: LatLng(
                                    (rider['latitude'] as num).toDouble(),
                                    (rider['longitude'] as num).toDouble(),
                                  ),
                                  width: 48,
                                  height: 48,
                                  child: Tooltip(
                                    message: 'Vehicle ${rider['driverId']}',
                                    child: Container(
                                      decoration: BoxDecoration(
                                        color: Colors.white,
                                        shape: BoxShape.circle,
                                        border: Border.all(
                                          color: colors.primary,
                                          width: 2,
                                        ),
                                        boxShadow: const [
                                          BoxShadow(
                                            color: Color(0x33000000),
                                            blurRadius: 8,
                                            offset: Offset(0, 3),
                                          ),
                                        ],
                                      ),
                                      child: Padding(
                                        padding: const EdgeInsets.all(3),
                                        child: Image.asset(
                                          'assets/images/auto.webp',
                                          fit: BoxFit.contain,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          const Positioned(
                            left: 8,
                            bottom: 8,
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                color: Color(0xEFFFFFFF),
                                borderRadius: BorderRadius.all(
                                  Radius.circular(6),
                                ),
                              ),
                              child: Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: 6,
                                  vertical: 3,
                                ),
                                child: Text(
                                  '© OpenStreetMap contributors',
                                  style: TextStyle(
                                    color: Colors.black87,
                                    fontSize: 10,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                      Positioned(
                        right: 12,
                        bottom: 42,
                        child: Material(
                          color: colors.surface,
                          elevation: 3,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(15),
                            side: BorderSide(color: colors.outlineVariant),
                          ),
                          child: InkWell(
                            borderRadius: BorderRadius.circular(15),
                            onTap: () => _map.move(home, 15),
                            child: SizedBox(
                              width: 48,
                              height: 48,
                              child: Icon(
                                Icons.home_rounded,
                                color: colors.primary,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
                child: nearbyRiders.isEmpty
                    ? _buildEmptyVehiclePanel(colors)
                    : _buildVehicleCards(colors, nearbyRiders),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildConnectionSummary(
    bool connected,
    ColorScheme colors,
    int nearbyRiderCount,
  ) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
      decoration: BoxDecoration(
        color: colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: colors.outlineVariant),
      ),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: (connected ? colors.primary : Colors.orange).withValues(
                alpha: .12,
              ),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(
              connected
                  ? Icons.wifi_tethering_rounded
                  : Icons.wifi_tethering_off_rounded,
              color: connected ? colors.primary : Colors.orange.shade800,
              size: 21,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  connected ? 'Live updates' : 'Connection status',
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 14,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  connected ? 'Connected to nearby vehicles' : _connection,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: colors.onSurfaceVariant,
                    fontSize: 12,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
            decoration: BoxDecoration(
              color: colors.surface,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
              '$nearbyRiderCount nearby',
              style: TextStyle(
                color: colors.primary,
                fontSize: 12,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildEmptyVehiclePanel(ColorScheme colors) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      decoration: BoxDecoration(
        color: colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: colors.outlineVariant),
      ),
      child: Row(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: colors.primary.withValues(alpha: .10),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Image.asset(
              'assets/images/auto.webp',
              width: 40,
              height: 40,
              fit: BoxFit.contain,
            ),
          ),
          const SizedBox(width: 13),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'No vehicles nearby yet',
                  style: TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 3),
                Text(
                  'Vehicles appear here when riders start sharing their location.',
                  style: TextStyle(
                    color: colors.onSurfaceVariant,
                    fontSize: 12,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildVehicleCards(
    ColorScheme colors,
    List<Map<String, dynamic>> riders,
  ) {
    return SizedBox(
      height: 104,
      child: PageView.builder(
        itemCount: riders.length,
        itemBuilder: (context, index) {
          final rider = riders[index];
          final point = LatLng(
            (rider['latitude'] as num).toDouble(),
            (rider['longitude'] as num).toDouble(),
          );
          final meters = const Distance()
              .as(LengthUnit.Meter, home, point)
              .round();
          final distance = meters >= 1000
              ? '${(meters / 1000).toStringAsFixed(1)} km'
              : '$meters m';

          return Card(
            elevation: 0,
            margin: const EdgeInsets.symmetric(horizontal: 2),
            color: colors.surfaceContainerLow,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18),
              side: BorderSide(color: colors.outlineVariant),
            ),
            child: InkWell(
              borderRadius: BorderRadius.circular(18),
              onTap: () => _map.move(point, 16),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 12,
                ),
                child: Row(
                  children: [
                    CircleAvatar(
                      backgroundColor: colors.surface,
                      child: Image.asset(
                        'assets/images/auto.webp',
                        width: 38,
                        height: 38,
                        fit: BoxFit.contain,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Rider ${rider['driverId']}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 15,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Tap to center on the vehicle',
                            style: TextStyle(
                              color: colors.onSurfaceVariant,
                              fontSize: 12,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 8,
                      ),
                      decoration: BoxDecoration(
                        color: colors.primary.withValues(alpha: .10),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        distance,
                        style: TextStyle(
                          color: colors.primary,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
