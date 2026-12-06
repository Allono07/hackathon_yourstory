// lib/screens/home_screen.dart
import 'package:flutter/material.dart';
import 'package:flutter_background_service/flutter_background_service.dart';
import 'package:provider/provider.dart';
import '../services/location_service.dart';
import '../providers/driver_provider.dart';
import 'package:geolocator/geolocator.dart';
import 'dart:async';
import 'login_screen.dart';
import '../widgets/logout_progress.dart';
import 'settings_screen.dart';
import 'rider_voice_screen.dart';
import 'rider_requests_screen.dart';
import '../services/auth_service.dart';
import '../services/rider_push_service.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({Key? key}) : super(key: key);

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final _driverIdController = TextEditingController();
  final _backendUrlController = TextEditingController();
  final service = FlutterBackgroundService();

  String? _lastDriverId;
  String? _lastBackendUrl;
  Map<String, dynamic>? _latestBackendResponse;

  bool _actionBusy = false;
  bool _locationEnabled = true;
  bool _backendResponseMinimized = false;
  StreamSubscription<ServiceStatus>? _serviceStatusSub;
  StreamSubscription? _updateSub, _responseSub;
  double? _dwellAnchorLat;
  double? _dwellAnchorLng;
  DateTime? _dwellAnchorSince;
  DateTime? _lastDwellCheckAt;
  bool _dwellCheckInFlight = false;
  bool _resolvingDwellCandidate = false;
  Map<String, dynamic>? _dwellPromptCandidate;
  final Map<String, DateTime> _dismissedDwellUntil = {};

  @override
  void initState() {
    super.initState();
    _loadSettings();
    _listenToService();
    WidgetsBinding.instance.addPostFrameCallback((_) => _checkServiceRunning());
    _checkLocationService();
    _serviceStatusSub = Geolocator.getServiceStatusStream().listen((status) {
      final enabled = status == ServiceStatus.enabled;
      if (mounted) {
        setState(() {
          _locationEnabled = enabled;
        });
      }

      final provider = Provider.of<DriverProvider>(context, listen: false);
      if (!enabled && provider.isTracking && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Location services disabled — tracking may stop sending locations',
            ),
            backgroundColor: Colors.red,
          ),
        );
      }
    });
  }

  Future<void> _checkLocationService() async {
    final enabled = await Geolocator.isLocationServiceEnabled();
    if (mounted) setState(() => _locationEnabled = enabled);
  }

  Future<void> _checkServiceRunning() async {
    try {
      final running = await service.isRunning();
      if (!mounted) return;
      final provider = Provider.of<DriverProvider>(context, listen: false);
      provider.setTracking(running);
    } catch (e) {
      debugPrint('Error checking service running: $e');
    }
  }

  void _loadSettings() {
    final provider = Provider.of<DriverProvider>(context, listen: false);
    _driverIdController.text = provider.driverId;
    _backendUrlController.text = provider.backendUrl;
    _lastDriverId = provider.driverId;
    _lastBackendUrl = provider.backendUrl;
  }

  void _listenToService() {
    _updateSub = service.on('update').listen((event) {
      if (event != null && mounted) {
        Provider.of<DriverProvider>(
          context,
          listen: false,
        ).updateLocation(event);
        final lat = (event['latitude'] as num?)?.toDouble();
        final lng = (event['longitude'] as num?)?.toDouble();
        if (lat != null && lng != null) {
          unawaited(_evaluateDwellAutoPrompt(lat, lng));
        }
      }
    });
    _responseSub = service.on('backendResponse').listen((event) {
      if (event != null && mounted) {
        if (event['status'] == 401 || event['status'] == 403) {
          context.read<DriverProvider>().setTracking(false);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                event['status'] == 401
                    ? 'Session expired. Sign out and sign in again.'
                    : 'Rider access denied. Check your registered phone and Rider ID.',
              ),
            ),
          );
        }
        setState(() {
          _latestBackendResponse = Map<String, dynamic>.from(event as Map);
          _backendResponseMinimized = true;
        });
      }
    });
  }

  Future<void> _evaluateDwellAutoPrompt(double lat, double lng) async {
    final now = DateTime.now();
    if (_dwellAnchorLat == null ||
        _dwellAnchorLng == null ||
        _dwellAnchorSince == null ||
        Geolocator.distanceBetween(_dwellAnchorLat!, _dwellAnchorLng!, lat, lng) >
            15) {
      _dwellAnchorLat = lat;
      _dwellAnchorLng = lng;
      _dwellAnchorSince = now;
      return;
    }

    if (now.difference(_dwellAnchorSince!) < const Duration(seconds: 30)) {
      return;
    }
    if (_dwellCheckInFlight ||
        (_lastDwellCheckAt != null &&
            now.difference(_lastDwellCheckAt!) < const Duration(seconds: 30))) {
      return;
    }

    _dwellCheckInFlight = true;
    _lastDwellCheckAt = now;
    try {
      final body = await AuthService.request(
        'POST',
        '/api/ai/rider/dwell-check',
        {'latitude': lat, 'longitude': lng},
      );
      if (!mounted) return;
      final candidate = body['data']?['candidate'];
      if (candidate is! Map) return;
      final candidateId = candidate['id']?.toString() ?? '';
      if (candidateId.isEmpty) return;
      final suppressedUntil = _dismissedDwellUntil[candidateId];
      if (suppressedUntil != null && now.isBefore(suppressedUntil)) return;

      setState(() {
        _dwellPromptCandidate = Map<String, dynamic>.from(candidate);
      });
    } catch (_) {
      // Dwell prompt is best-effort; never interrupt active location sharing.
    } finally {
      _dwellCheckInFlight = false;
    }
  }

  Future<void> _resolveDwellCandidate() async {
    final candidate = _dwellPromptCandidate;
    final requestId = candidate?['id']?.toString() ?? '';
    if (_resolvingDwellCandidate || requestId.isEmpty) return;
    setState(() => _resolvingDwellCandidate = true);
    try {
      await AuthService.request(
        'PATCH',
        '/api/ai/rider/requests/$requestId',
        {
          'status': 'resolved',
          'note': 'Resolved while stopped near request location',
        },
      );
      if (!mounted) return;
      setState(() {
        _dismissedDwellUntil[requestId] = DateTime.now().add(
          const Duration(minutes: 10),
        );
        _dwellPromptCandidate = null;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Nearby service request marked resolved.')),
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _resolvingDwellCandidate = false);
    }
  }

  Widget _buildDwellPromptBanner() {
    final candidate = _dwellPromptCandidate;
    if (candidate == null) return const SizedBox.shrink();
    final street = candidate['street_name']?.toString().trim() ?? '';
    final distance = candidate['distanceMeters'];
    final locationLabel = street.isNotEmpty
        ? '$street (${distance ?? '?'} m away)'
        : '${distance ?? '?'} m away';
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xFFFFF8DB),
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: const Color(0xFFD97706), width: 1.5),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(
                  Icons.near_me_rounded,
                  color: Color(0xFF92400E),
                  size: 20,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Stopped near $locationLabel — mark resolved?',
                    style: const TextStyle(
                      color: Color(0xFF451A03),
                      fontWeight: FontWeight.w800,
                      fontSize: 14,
                    ),
                  ),
                ),
                IconButton(
                  tooltip: 'Dismiss',
                  icon: const Icon(Icons.close, size: 18, color: Color(0xFF92400E)),
                  onPressed: () {
                    final id = candidate['id']?.toString() ?? '';
                    setState(() {
                      if (id.isNotEmpty) {
                        _dismissedDwellUntil[id] = DateTime.now().add(
                          const Duration(minutes: 10),
                        );
                      }
                      _dwellPromptCandidate = null;
                    });
                  },
                ),
              ],
            ),
            if ((candidate['description']?.toString() ?? '').isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                candidate['description'].toString(),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Color(0xFF78350F), fontSize: 13),
              ),
            ],
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: FilledButton.icon(
                    onPressed:
                        _resolvingDwellCandidate ? null : _resolveDwellCandidate,
                    icon: const Icon(Icons.check_circle_outline, size: 18),
                    label: Text(
                      _resolvingDwellCandidate ? 'Saving…' : 'Mark resolved',
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                OutlinedButton.icon(
                  onPressed: () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => const RiderVoiceScreen(),
                      ),
                    );
                  },
                  icon: const Icon(Icons.mic_rounded, size: 18),
                  label: const Text('Co-Pilot'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildBackendResponsePanel() {
    final response = _latestBackendResponse;
    if (response == null) return const SizedBox.shrink();

    final status = response['status']?.toString() ?? 'unknown';
    final body = response['body']?.toString() ?? '';
    final endpoint = response['endpoint']?.toString() ?? '';
    final isSuccess = status.startsWith('2');
    final accentColor = isSuccess ? Colors.green : Colors.orange;

    if (_backendResponseMinimized) {
      return Padding(
        padding: const EdgeInsets.only(top: 16),
        child: Material(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () => setState(() => _backendResponseMinimized = false),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              decoration: BoxDecoration(
                border: Border.all(color: accentColor.shade100),
                borderRadius: BorderRadius.circular(16),
              ),
              child: Row(
                children: [
                  Icon(Icons.cloud_done_rounded, color: accentColor.shade700),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      isSuccess
                          ? 'Location update delivered'
                          : 'Connection needs attention',
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                  Icon(Icons.expand_less_rounded, color: Colors.grey.shade700),
                ],
              ),
            ),
          ),
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Container(
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: accentColor.shade100),
          boxShadow: [
            BoxShadow(
              color: Colors.grey.withValues(alpha: 0.06),
              blurRadius: 12,
              offset: const Offset(0, 4),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 8, 8),
              child: Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: accentColor.shade50,
                      shape: BoxShape.circle,
                    ),
                    child: Icon(
                      Icons.cloud_sync_rounded,
                      color: accentColor.shade700,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Backend Response',
                          style: TextStyle(
                            color: Colors.grey.shade600,
                            fontSize: 13,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '$status ${endpoint.isEmpty ? '' : endpoint}',
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 16,
                            color: Theme.of(context).colorScheme.onSurface,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: 'Minimize response',
                    icon: const Icon(Icons.expand_more_rounded),
                    onPressed: () {
                      setState(() => _backendResponseMinimized = true);
                    },
                  ),
                ],
              ),
            ),
            if (body.isNotEmpty)
              Container(
                constraints: const BoxConstraints(maxHeight: 180),
                margin: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Colors.grey.shade50,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: Colors.grey.shade200),
                ),
                child: SingleChildScrollView(
                  child: SelectableText(
                    body,
                    style: TextStyle(
                      color: Colors.grey.shade800,
                      fontSize: 13,
                      height: 1.35,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _toggleTracking() async {
    if (_actionBusy) return;
    setState(() => _actionBusy = true);
    try {
      if (context.read<DriverProvider>().isTracking) {
        await _stopTracking();
      } else {
        await _startTracking();
      }
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => _actionBusy = false);
    }
  }

  Future<void> _startTracking() async {
    final provider = Provider.of<DriverProvider>(context, listen: false);

    if (!_locationEnabled) {
      showDialog(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Location Disabled'),
          content: const Text(
            'Please enable location services to start tracking.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: () {
                Navigator.pop(context);
                Geolocator.openLocationSettings();
              },
              child: const Text('Open Settings'),
            ),
          ],
        ),
      );
      return;
    }

    if (_driverIdController.text.isEmpty) {
      _showSettingsDialog();
      return;
    }

    final hasNotificationPermission =
        await LocationService.requestTrackingNotificationPermission();
    if (!hasNotificationPermission) {
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: const Text('Allow tracking notification'),
          content: const Text(
            'Android hides the ongoing tracking notification unless '
            'notifications are allowed. Enable notifications so you can see '
            'when location sharing is active.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                Navigator.pop(dialogContext);
                await LocationService.openApplicationSettings();
              },
              child: const Text('Open settings'),
            ),
          ],
        ),
      );
      return;
    }

    final hasPermission = await LocationService.requestPermissions();
    if (!hasPermission) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Location permission is required')),
      );
      return;
    }

    await provider.setDriverId(_driverIdController.text);
    await provider.setBackendUrl(_backendUrlController.text);

    await service.startService();
    provider.setTracking(true);

    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Tracking started'),
          backgroundColor: Colors.green,
        ),
      );
    }
  }

  Future<void> _stopTracking() async {
    final provider = Provider.of<DriverProvider>(context, listen: false);

    service.invoke('stopService');
    for (var attempt = 0; attempt < 200; attempt++) {
      if (!await service.isRunning()) break;
      await Future<void>.delayed(const Duration(milliseconds: 200));
    }
    if (await service.isRunning())
      throw Exception('Tracking is still stopping. Please retry.');
    provider.setTracking(false);

    if (mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Tracking stopped')));
    }
  }

  void _showSettingsDialog() {
    Navigator.of(
      context,
    ).push(MaterialPageRoute(builder: (_) => const SettingsScreen()));
  }

  Future<void> _logout() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text('Location sharing will stop.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    final provider = context.read<DriverProvider>();
    try {
      await withLogoutProgress(context, () async {
        if (provider.isTracking) await _stopTracking();
        await RiderPushService.unregisterCurrentInstallation();
        await AuthService.logout();
        await provider.setLoggedIn(false);
      });
      if (mounted)
        Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (_) => const LoginScreen()),
          (_) => false,
        );
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not sign out. Please retry. $e')),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Theme.of(context).scaffoldBackgroundColor,
      appBar: AppBar(
        title: const Text(
          'Trash Buddy • Rider',
          style: TextStyle(fontWeight: FontWeight.bold),
        ),
        leading: IconButton(
          tooltip: 'Profile settings',
          icon: const Icon(Icons.account_circle_outlined),
          onPressed: _showSettingsDialog,
        ),
        centerTitle: true,
        elevation: 0,
        backgroundColor: const Color(0xFF145DA0),
        foregroundColor: Colors.white,
        actions: [
          IconButton(
            icon: const Icon(Icons.logout_rounded),
            onPressed: _logout,
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: const Color(0xFF145DA0),
        foregroundColor: Colors.white,
        onPressed: () {
          Navigator.of(context).push(
            MaterialPageRoute(builder: (_) => const RiderVoiceScreen()),
          );
        },
        icon: const Icon(Icons.mic_rounded, size: 26),
        label: const Text(
          'Voice Co-Pilot',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
      ),
      body: Consumer<DriverProvider>(
        builder: (context, provider, child) {
          // Sync controllers if needed
          if (provider.driverId != _lastDriverId) {
            _driverIdController.text = provider.driverId;
            _lastDriverId = provider.driverId;
          }
          if (provider.backendUrl != _lastBackendUrl) {
            _backendUrlController.text = provider.backendUrl;
            _lastBackendUrl = provider.backendUrl;
          }

          return SingleChildScrollView(
            padding: const EdgeInsets.only(bottom: 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  padding: const EdgeInsets.all(24),
                  decoration: BoxDecoration(
                    color: const Color(0xFF145DA0),
                    borderRadius: const BorderRadius.vertical(
                      bottom: Radius.circular(28),
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Center(
                        child: Image.asset(
                          'assets/images/truck_mascot.png',
                          height: 150,
                          fit: BoxFit.contain,
                          cacheWidth: 600,
                        ),
                      ),
                      const SizedBox(height: 16),
                      Text(
                        provider.isTracking
                            ? 'You’re on the move'
                            : 'Ready for your route?',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 22,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Chip(
                        avatar: Icon(
                          provider.isTracking
                              ? Icons.sensors
                              : Icons.pause_circle_outline,
                          size: 18,
                        ),
                        label: Text(
                          provider.isTracking ? 'Sharing location' : 'Off duty',
                        ),
                      ),
                    ],
                  ),
                ),
                if (!_locationEnabled)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
                    child: Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: Colors.red.shade50,
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: Colors.red.shade100),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            Icons.warning_amber_rounded,
                            color: Colors.red.shade700,
                            size: 28,
                          ),
                          const SizedBox(width: 16),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Location Disabled',
                                  style: TextStyle(
                                    color: Colors.red.shade900,
                                    fontWeight: FontWeight.bold,
                                    fontSize: 16,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  'Enable location to start tracking',
                                  style: TextStyle(
                                    color: Colors.red.shade700,
                                    fontSize: 14,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          TextButton(
                            onPressed: Geolocator.openLocationSettings,
                            style: TextButton.styleFrom(
                              backgroundColor: Colors.white,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(8),
                              ),
                            ),
                            child: Text(
                              'Settings',
                              style: TextStyle(color: Colors.red.shade700),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const SizedBox(height: 20),
                      SizedBox(
                        height: 58,
                        child: FilledButton.icon(
                          style: FilledButton.styleFrom(
                            backgroundColor: provider.isTracking
                                ? const Color(0xFFFFD600)
                                : const Color(0xFF195C20),
                            foregroundColor: provider.isTracking
                                ? Colors.black
                                : Colors.white,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(18),
                            ),
                          ),
                          onPressed: _actionBusy ? null : _toggleTracking,
                          icon: Icon(
                            provider.isTracking
                                ? Icons.stop_circle_outlined
                                : Icons.play_arrow_rounded,
                          ),
                          label: Text(
                            _actionBusy
                                ? 'Please wait…'
                                : provider.isTracking
                                ? 'Stop sharing location'
                                : 'Start sharing location',
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                      SizedBox(
                        height: 76,
                        child: FilledButton.icon(
                          style: FilledButton.styleFrom(
                            backgroundColor: const Color(0xFF145DA0),
                            foregroundColor: Colors.white,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(20),
                            ),
                          ),
                          onPressed: () {
                            Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => const RiderVoiceScreen(),
                              ),
                            );
                          },
                          icon: const Icon(Icons.mic_rounded, size: 28),
                          label: const Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Hands-Free Voice Co-Pilot',
                                style: TextStyle(
                                  fontSize: 17,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              Text(
                                'Nearest houses, skip street, or resolve requests',
                                style: TextStyle(fontSize: 12),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 10),
                      OutlinedButton.icon(
                        onPressed: () {
                          Navigator.of(context).push(
                            MaterialPageRoute(
                              builder: (_) => const RiderRequestsScreen(),
                            ),
                          );
                        },
                        icon: const Icon(Icons.inbox_outlined),
                        label: const Text('Pending resident requests'),
                      ),
                      _buildDwellPromptBanner(),
                      const SizedBox(height: 28),
                      const Text(
                        'Your ride',
                        style: TextStyle(
                          fontSize: 20,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 12),
                      // Driver ID Card
                      Container(
                        padding: const EdgeInsets.all(20),
                        decoration: BoxDecoration(
                          color: Theme.of(context).colorScheme.surfaceContainer,
                          borderRadius: BorderRadius.circular(20),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.grey.withOpacity(0.05),
                              blurRadius: 10,
                              offset: const Offset(0, 4),
                            ),
                          ],
                        ),
                        child: Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: Theme.of(
                                  context,
                                ).colorScheme.primaryContainer,
                                shape: BoxShape.circle,
                              ),
                              child: Icon(
                                Icons.badge_rounded,
                                color: Theme.of(context).colorScheme.primary,
                              ),
                            ),
                            const SizedBox(width: 16),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Rider ID',
                                    style: TextStyle(
                                      color: Colors.grey.shade600,
                                      fontSize: 14,
                                    ),
                                  ),
                                  Text(
                                    provider.driverId.isEmpty
                                        ? 'Not Set'
                                        : provider.driverId,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontWeight: FontWeight.bold,
                                      fontSize: 18,
                                      color: Theme.of(
                                        context,
                                      ).colorScheme.onSurface,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),

                      _buildBackendResponsePanel(),
                    ],
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  @override
  void dispose() {
    _serviceStatusSub?.cancel();
    _updateSub?.cancel();
    _responseSub?.cancel();
    _driverIdController.dispose();
    _backendUrlController.dispose();
    super.dispose();
  }
}
