import 'dart:async';
import '../widgets/logout_progress.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../services/background_settings_service.dart';
import 'package:latlong2/latlong.dart';
import '../services/api_service.dart';
import '../services/fcm_service.dart';
import 'profile_completion_screen.dart';
import 'drivers_map_screen.dart';
import 'profile_screen.dart';
import 'ai_voice_screen.dart';
import 'notification_center_screen.dart';
import '../services/notification_center_service.dart';
import 'package:flutter_map/flutter_map.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final MapController _mapController = MapController();
  Map<String, dynamic>? _profile;
  bool _loading = true, _saving = false, _savingPreference = false;
  Map<String, dynamic>? _confirmedProfile;
  Map<String, bool>? _desiredPreference;
  Future<void>? _preferenceWriteFlight;
  bool _checkedBackgroundPrompt = false;
  String? _error;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _mapController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final response = await ApiService.request('GET', '/api/me');
      final prefs = await SharedPreferences.getInstance();
      final shouldAsk =
          response['data'] != null &&
          !(prefs.getBool('notification_permission_asked') ?? false);
      if (shouldAsk) await prefs.setBool('notification_permission_asked', true);
      if (mounted) {
        final loadedProfile = response['data'] as Map<String, dynamic>?;
        setState(() {
          _profile = loadedProfile;
          _confirmedProfile = loadedProfile == null
              ? null
              : Map<String, dynamic>.from(loadedProfile);
        });
        if (!_checkedBackgroundPrompt && _profile != null) {
          _checkedBackgroundPrompt = true;
        }
        unawaited(_finishDeviceSetup(shouldAsk));
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _finishDeviceSetup(bool shouldAskPermission) async {
    unawaited(FCMService.sync(requestPermission: shouldAskPermission));
    await WidgetsBinding.instance.endOfFrame;
    if (mounted) await _maybeShowBackgroundSettingsPrompt();
  }

  void _saveReminderPreference(bool push, bool calls) {
    final current = _profile;
    if (current == null) return;
    final nextPreference = push
        ? (calls ? 'both' : 'push')
        : (calls ? 'call' : 'none');
    setState(() {
      _profile = Map<String, dynamic>.from(current)
        ..['notificationPreference'] = nextPreference;
      _desiredPreference = {'push': push, 'calls': calls};
      _savingPreference = true;
    });
    _preferenceWriteFlight ??= _flushPreferenceWrites();
  }

  Future<void> _flushPreferenceWrites() async {
    while (_desiredPreference != null) {
      final target = _desiredPreference!;
      _desiredPreference = null;
      final nextPreference = target['push']!
          ? (target['calls']! ? 'both' : 'push')
          : (target['calls']! ? 'call' : 'none');
      try {
        final data = await ApiService.request('PATCH', '/api/me/profile', {
          'notificationPreference': nextPreference,
        });
        _confirmedProfile = Map<String, dynamic>.from(
          data['data'] as Map<String, dynamic>,
        );
        if (_desiredPreference == null && mounted) {
          setState(() => _profile = _confirmedProfile);
        }
        if (target['push']!) {
          unawaited(FCMService.sync(requestPermission: true));
        }
      } catch (e) {
        if (_desiredPreference == null && mounted) {
          setState(() => _profile = _confirmedProfile);
          _message(e.toString());
        }
      }
    }
    _preferenceWriteFlight = null;
    if (mounted) setState(() => _savingPreference = false);
  }

  void _recenterOnSavedHome(double? latitude, double? longitude) {
    if (latitude == null || longitude == null) {
      _message('Add your home location in Profile first.');
      return;
    }
    _mapController.move(LatLng(latitude, longitude), 15);
  }

  Future<void> _openProfile(Map<String, dynamic> profile) async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ProfileScreen(
          profile: profile,
          onProfileChanged: (updatedProfile) {
            if (mounted) setState(() => _profile = updatedProfile);
          },
        ),
      ),
    );
  }

  void _message(String text) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
    }
  }

  Future<void> _logout() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text(
          'Reminders will stop on this device until you sign in again.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _saving = true);
    try {
      await withLogoutProgress(context, FCMService.logout);
    } catch (_) {
      _message(
        'Could not sign out safely. Reconnect and retry so we can stop your notifications.',
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    if (_error != null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Trash Buddy')),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.cloud_off_outlined, size: 48),
                const SizedBox(height: 16),
                Text(_error!, textAlign: TextAlign.center),
                const SizedBox(height: 16),
                FilledButton(onPressed: _load, child: const Text('Try again')),
                TextButton(
                  onPressed: _saving ? null : _logout,
                  child: const Text('Return to sign in'),
                ),
              ],
            ),
          ),
        ),
      );
    }
    if (_profile == null) return ProfileCompletionScreen(onSaved: _load);
    final p = _profile!;
    final scheme = Theme.of(context).colorScheme;
    final latitude = (p['latitude'] as num?)?.toDouble();
    final longitude = (p['longitude'] as num?)?.toDouble();
    final addressTitle =
        [p['address'], p['locality']]
            .where((v) => v != null && v.toString().trim().isNotEmpty)
            .firstOrNull
            ?.toString() ??
        'Your collection address';
    final addressSubtitle = [
      p['street'],
      p['lane'],
      if (addressTitle != p['locality']) p['locality'],
      p['pincode'],
    ].where((v) => v != null && v.toString().trim().isNotEmpty).join(', ');
    final preference = p['notificationPreference'];
    final pushEnabled = preference == 'push' || preference == 'both';
    final callsEnabled = preference == 'call' || preference == 'both';
    return Scaffold(
      body: AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle(
          statusBarColor: const Color(0xFF195C20),
          statusBarIconBrightness: Brightness.light,
          statusBarBrightness: Brightness.dark,
        ),
        child: SafeArea(
          top: false,
          child: SingleChildScrollView(
            child: Column(
              children: [
                Container(
                  height: 190 + MediaQuery.paddingOf(context).top,
                  width: double.infinity,
                  decoration: BoxDecoration(
                    color: const Color(0xFF195C20),
                    borderRadius: const BorderRadius.vertical(
                      bottom: Radius.circular(30),
                    ),
                  ),
                  child: Stack(
                    children: [
                      Positioned(
                        top: MediaQuery.paddingOf(context).top + 16,
                        left: 16,
                        right: 8,
                        child: Row(
                          children: [
                            GestureDetector(
                              onTap: () => _openProfile(p),
                              child: Tooltip(
                                message: 'Profile settings',
                                child: CircleAvatar(
                                  radius: 21,
                                  backgroundColor: Colors.white,
                                  child: CircleAvatar(
                                    radius: 19,
                                    backgroundColor: const Color(0xFF287B32),
                                    child: const Icon(
                                      Icons.person,
                                      color: Colors.white,
                                      size: 27,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text(
                                    'Welcome back,',
                                    maxLines: 1,
                                    softWrap: false,
                                    overflow: TextOverflow.fade,
                                    style: Theme.of(context)
                                        .textTheme
                                        .bodyMedium
                                        ?.copyWith(
                                          color: Colors.white70,
                                          fontSize: 13.5,
                                        ),
                                  ),
                                  Text(
                                    _firstName(p['name']),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleLarge
                                        ?.copyWith(
                                          color: Colors.white,
                                          fontWeight: FontWeight.w700,
                                          fontSize: 20,
                                        ),
                                  ),
                                ],
                              ),
                            ),
                            Container(
                              margin: const EdgeInsets.only(right: 2),
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: .16),
                                borderRadius: BorderRadius.circular(14),
                                border: Border.all(
                                  color: Colors.white.withValues(alpha: .28),
                                ),
                              ),
                              child: TextButton.icon(
                                onPressed: () => Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                    builder: (_) => const AiVoiceScreen(),
                                  ),
                                ),
                                style: TextButton.styleFrom(
                                  foregroundColor: Colors.white,
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 9,
                                    vertical: 7,
                                  ),
                                  minimumSize: Size.zero,
                                  tapTargetSize:
                                      MaterialTapTargetSize.shrinkWrap,
                                ),
                                icon: const Icon(
                                  Icons.graphic_eq_rounded,
                                  size: 17,
                                ),
                                label: const Text(
                                  'AI',
                                  style: TextStyle(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 13,
                                  ),
                                ),
                              ),
                            ),
                            ValueListenableBuilder<int>(
                              valueListenable: NotificationCenterService
                                  .instance
                                  .unreadCount,
                              builder: (context, unread, _) => Stack(
                                clipBehavior: Clip.none,
                                children: [
                                  IconButton(
                                    tooltip: 'Notifications & status',
                                    onPressed: () => Navigator.push(
                                      context,
                                      MaterialPageRoute(
                                        builder: (_) =>
                                            const NotificationCenterScreen(),
                                      ),
                                    ),
                                    padding: const EdgeInsets.all(6),
                                    constraints: const BoxConstraints(
                                      minWidth: 38,
                                      minHeight: 38,
                                    ),
                                    color: Colors.white,
                                    icon: const Icon(
                                      Icons.notifications_outlined,
                                    ),
                                  ),
                                  if (unread > 0)
                                    Positioned(
                                      right: 4,
                                      top: 4,
                                      child: IgnorePointer(
                                        child: Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 5,
                                            vertical: 1,
                                          ),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFFFFD600),
                                            borderRadius: BorderRadius.circular(
                                              99,
                                            ),
                                          ),
                                          constraints: const BoxConstraints(
                                            minWidth: 16,
                                            minHeight: 16,
                                          ),
                                          child: Text(
                                            unread > 99 ? '99+' : '$unread',
                                            textAlign: TextAlign.center,
                                            style: const TextStyle(
                                              color: Colors.black,
                                              fontSize: 10,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                            IconButton(
                              tooltip: 'Sign out',
                              onPressed: _saving ? null : _logout,
                              padding: const EdgeInsets.all(6),
                              constraints: const BoxConstraints(
                                minWidth: 38,
                                minHeight: 38,
                              ),
                              color: Colors.white,
                              icon: const Icon(Icons.logout),
                            ),
                          ],
                        ),
                      ),
                      Positioned(
                        bottom: 8,
                        left: 0,
                        right: 0,
                        child: IgnorePointer(
                          child: Image.asset(
                            'assets/images/trash_buddy.png',
                            height: 108,
                            cacheWidth: 360,
                            fit: BoxFit.contain,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 16, 16, 10),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'Your Location',
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
                SizedBox(
                  height: 230,
                  width: double.infinity,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(24),
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          FlutterMap(
                            mapController: _mapController,
                            options: MapOptions(
                              initialCenter:
                                  latitude != null && longitude != null
                                  ? LatLng(latitude, longitude)
                                  : const LatLng(12.9716, 77.5946),
                              initialZoom: latitude != null && longitude != null
                                  ? 15
                                  : 11,
                            ),
                            children: [
                              TileLayer(
                                urlTemplate: const String.fromEnvironment(
                                  'MAP_TILE_URL',
                                  defaultValue:
                                      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                                ),
                                userAgentPackageName:
                                    'com.example.resident_app',
                              ),
                              MarkerLayer(
                                markers: [
                                  if (latitude != null && longitude != null)
                                    Marker(
                                      point: LatLng(latitude, longitude),
                                      width: 48,
                                      height: 48,
                                      child: const Icon(
                                        Icons.location_on,
                                        color: Color(0xFFE53935),
                                        size: 44,
                                      ),
                                    ),
                                ],
                              ),
                              const Align(
                                alignment: Alignment.bottomLeft,
                                child: ColoredBox(
                                  color: Colors.white,
                                  child: Padding(
                                    padding: EdgeInsets.all(3),
                                    child: Text(
                                      '© OpenStreetMap contributors',
                                      style: TextStyle(
                                        fontSize: 10,
                                        color: Colors.black87,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          Positioned(
                            right: 12,
                            bottom: 14,
                            child: FloatingActionButton.small(
                              heroTag: 'home-current-location',
                              tooltip: 'Recenter on saved home location',
                              onPressed: () =>
                                  _recenterOnSavedHome(latitude, longitude),
                              backgroundColor: Colors.white,
                              foregroundColor: scheme.primary,
                              child: const Icon(Icons.home_outlined),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                Container(
                  margin: const EdgeInsets.symmetric(horizontal: 16),
                  decoration: BoxDecoration(
                    color: Theme.of(
                      context,
                    ).colorScheme.surfaceContainerHighest,
                    borderRadius: BorderRadius.circular(24),
                  ),
                  padding: const EdgeInsets.fromLTRB(16, 10, 8, 10),
                  child: Row(
                    children: [
                      Icon(Icons.location_on_outlined, color: scheme.primary),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              addressTitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.titleMedium
                                  ?.copyWith(fontWeight: FontWeight.w600),
                            ),
                            if (addressSubtitle.isNotEmpty)
                              Text(
                                addressSubtitle,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodyMedium
                                    ?.copyWith(color: scheme.onSurfaceVariant),
                              ),
                          ],
                        ),
                      ),
                      IconButton(
                        tooltip: 'Edit profile',
                        onPressed: () => _openProfile(p),
                        icon: const Icon(Icons.edit_outlined),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                  child: SizedBox(
                    width: double.infinity,
                    height: 50,
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: const Color(0xFFFFD600),
                        foregroundColor: Colors.black,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) => DriversMapScreen(
                            homeLatitude: latitude,
                            homeLongitude: longitude,
                          ),
                        ),
                      ),
                      icon: const Icon(Icons.local_shipping_outlined),
                      label: const Text(
                        'View live location',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                  child: Material(
                    color: scheme.primary.withValues(alpha: .07),
                    borderRadius: BorderRadius.circular(20),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(20),
                      onTap: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) => const AiVoiceScreen(),
                        ),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 16,
                          vertical: 13,
                        ),
                        child: Row(
                          children: [
                            Container(
                              width: 42,
                              height: 42,
                              decoration: BoxDecoration(
                                color: scheme.primary,
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: const Icon(
                                Icons.graphic_eq_rounded,
                                color: Colors.white,
                              ),
                            ),
                            const SizedBox(width: 13),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Talk to TrashBuddy',
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleSmall
                                        ?.copyWith(fontWeight: FontWeight.w800),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    'Ask about collection, photo triage, or report an issue',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context).textTheme.bodySmall
                                        ?.copyWith(
                                          color: scheme.onSurfaceVariant,
                                        ),
                                  ),
                                ],
                              ),
                            ),
                            Icon(
                              Icons.arrow_forward_rounded,
                              color: scheme.primary,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
                Container(
                  margin: const EdgeInsets.fromLTRB(16, 10, 16, 16),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 20,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    color: scheme.surfaceContainerHighest,
                    borderRadius: BorderRadius.circular(18),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceAround,
                    children: [
                      _reminderControl(
                        Icons.call_outlined,
                        'Automated calls',
                        callsEnabled,
                        () =>
                            _saveReminderPreference(pushEnabled, !callsEnabled),
                      ),
                      Container(
                        width: 1,
                        height: 28,
                        color: scheme.outlineVariant,
                      ),
                      _reminderControl(
                        Icons.notifications_outlined,
                        'Push notifications',
                        pushEnabled,
                        () =>
                            _saveReminderPreference(!pushEnabled, callsEnabled),
                      ),
                      if (_savingPreference) ...[
                        const SizedBox(width: 8),
                        const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _reminderControl(
    IconData icon,
    String label,
    bool enabled,
    VoidCallback onChanged,
  ) {
    return Semantics(
      label: label,
      child: Row(
        children: [
          Tooltip(message: label, child: Icon(icon, size: 23)),
          const SizedBox(width: 8),
          Switch.adaptive(
            value: enabled,
            activeTrackColor: const Color(0xFF287B32),
            onChanged: (_) => onChanged(),
          ),
        ],
      ),
    );
  }

  String _firstName(dynamic value) {
    final name = value?.toString().trim() ?? '';
    return name.isEmpty ? 'there' : name.split(RegExp(r'\s+')).first;
  }

  Future<void> _maybeShowBackgroundSettingsPrompt() async {
    final userId = ApiService.currentUserId;
    if (userId == null) return;
    BackgroundSettingsStatus? status;
    try {
      status = await BackgroundSettingsService.check();
    } catch (_) {
      return;
    }
    if (!mounted || status == null || !status.needsAttention) return;
    final currentStatus = status;

    final prefs = await SharedPreferences.getInstance();
    final now = DateTime.now();
    bool canPrompt(String countKey, String shownAtKey) {
      final count = prefs.getInt(countKey) ?? 0;
      final previous = prefs.getInt(shownAtKey);
      return count < 3 &&
          (count == 0 ||
              previous == null ||
              now.difference(DateTime.fromMillisecondsSinceEpoch(previous)) >=
                  const Duration(days: 2));
    }

    final backgroundNeedsAttention =
        !currentStatus.batteryOptimizationDisabled ||
        !currentStatus.backgroundActivityAllowed;
    final askBackground =
        backgroundNeedsAttention &&
        canPrompt(
          'background_settings_prompt_count_$userId',
          'background_settings_prompt_shown_at_$userId',
        );
    final askFullScreen =
        !currentStatus.fullScreenIntentAllowed &&
        canPrompt(
          'full_screen_prompt_count_$userId',
          'full_screen_prompt_shown_at_$userId',
        );
    if (!askBackground && !askFullScreen) return;

    Future<void> recordPrompt(String countKey, String shownAtKey) async {
      await prefs.setInt(countKey, (prefs.getInt(countKey) ?? 0) + 1);
      await prefs.setInt(shownAtKey, now.millisecondsSinceEpoch);
    }

    if (askBackground) {
      await recordPrompt(
        'background_settings_prompt_count_$userId',
        'background_settings_prompt_shown_at_$userId',
      );
    }
    if (askFullScreen) {
      await recordPrompt(
        'full_screen_prompt_count_$userId',
        'full_screen_prompt_shown_at_$userId',
      );
    }
    if (!mounted) return;

    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        icon: const Icon(Icons.notifications_active_outlined),
        title: const Text('Keep collection reminders reliable'),
        content: Text(
          [
            if (!currentStatus.batteryOptimizationDisabled)
              'Battery optimization is enabled for Trash Buddy.',
            if (!currentStatus.backgroundActivityAllowed)
              'Background activity is restricted for Trash Buddy.',
            if (!currentStatus.fullScreenIntentAllowed)
              'Full-screen access is off, so urgent alerts may not open over the lock screen.',
          ].join('\n\n'),
        ),
        actions: [
          if (!currentStatus.batteryOptimizationDisabled)
            TextButton.icon(
              onPressed: () async {
                Navigator.pop(dialogContext);
                try {
                  await BackgroundSettingsService.openBatterySettings();
                } catch (_) {}
              },
              icon: const Icon(Icons.battery_saver_outlined),
              label: const Text('Battery settings'),
            ),
          if (!currentStatus.backgroundActivityAllowed)
            TextButton.icon(
              onPressed: () async {
                Navigator.pop(dialogContext);
                try {
                  await BackgroundSettingsService.openBackgroundActivitySettings();
                } catch (_) {}
              },
              icon: const Icon(Icons.settings_outlined),
              label: const Text('Background settings'),
            ),
          if (!currentStatus.fullScreenIntentAllowed)
            TextButton.icon(
              onPressed: () async {
                Navigator.pop(dialogContext);
                try {
                  await BackgroundSettingsService.openFullScreenIntentSettings();
                } catch (_) {}
              },
              icon: const Icon(Icons.fullscreen_outlined),
              label: const Text('Full-screen settings'),
            ),
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: const Text('Later'),
          ),
        ],
      ),
    );
  }
}
