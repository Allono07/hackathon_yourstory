import 'dart:async';
import '../widgets/logout_progress.dart';
import 'package:flutter/material.dart';
import 'package:permission_handler/permission_handler.dart';
import '../services/api_service.dart';
import '../services/background_settings_service.dart';
import '../services/fcm_service.dart';
import '../services/theme_service.dart';
import 'profile_completion_screen.dart';
import 'notification_center_screen.dart';
import 'service_requests_screen.dart';

class ProfileScreen extends StatefulWidget {
  final Map<String, dynamic> profile;
  final ValueChanged<Map<String, dynamic>> onProfileChanged;
  const ProfileScreen({
    super.key,
    required this.profile,
    required this.onProfileChanged,
  });

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen>
    with WidgetsBindingObserver {
  late Map<String, dynamic> _profile;
  bool _saving = false;
  bool _pushAllowed = false;
  BackgroundSettingsStatus? _backgroundStatus;
  bool _checkingBackground = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _profile = Map<String, dynamic>.from(widget.profile);
    _checkNotificationPermission();
    _refreshBackgroundStatus();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _refreshBackgroundStatus();
      _checkNotificationPermission();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<void> _refreshBackgroundStatus() async {
    setState(() => _checkingBackground = true);
    try {
      final status = await BackgroundSettingsService.check();
      if (mounted) setState(() => _backgroundStatus = status);
    } catch (_) {
      if (mounted) setState(() => _backgroundStatus = null);
    } finally {
      if (mounted) setState(() => _checkingBackground = false);
    }
  }

  Future<void> _checkNotificationPermission() async {
    final allowed = await Permission.notification.isGranted;
    if (mounted) setState(() => _pushAllowed = allowed);
  }

  Future<void> _preference(bool push, bool calls) async {
    final previous = _profile;
    setState(() {
      _saving = true;
      _profile = Map<String, dynamic>.from(previous)
        ..['notificationPreference'] = push
            ? (calls ? 'both' : 'push')
            : (calls ? 'call' : 'none');
    });
    widget.onProfileChanged(_profile);
    try {
      final data = await ApiService.request('PATCH', '/api/me/profile', {
        'notificationPreference': push
            ? (calls ? 'both' : 'push')
            : (calls ? 'call' : 'none'),
      });
      if (push) unawaited(FCMService.sync(requestPermission: true));
      final allowed = await Permission.notification.isGranted;
      if (mounted) {
        setState(() {
          _profile = data['data'] as Map<String, dynamic>;
          _pushAllowed = allowed;
        });
      }
      widget.onProfileChanged(_profile);
    } catch (e) {
      if (mounted) setState(() => _profile = previous);
      widget.onProfileChanged(previous);
      _message(e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _edit() async {
    final changed = await Navigator.push<Map<String, dynamic>>(
      context,
      MaterialPageRoute(
        builder: (_) => ProfileCompletionScreen(profile: _profile),
      ),
    );
    if (changed != null && mounted) {
      setState(() => _profile = changed);
      widget.onProfileChanged(changed);
    }
  }

  Future<void> _confirmSignOut() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        icon: const Icon(Icons.logout),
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
    } catch (e) {
      if (mounted) {
        _message('Could not sign out safely. Reconnect and retry. ($e)');
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _message(String text) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  @override
  Widget build(BuildContext context) {
    final pref = _profile['notificationPreference'];
    final push = pref == 'push' || pref == 'both';
    final calls = pref == 'call' || pref == 'both';
    final address =
        [
              _profile['address'],
              _profile['street'],
              _profile['lane'],
              _profile['locality'],
              _profile['pincode'],
            ]
            .where(
              (value) => value != null && value.toString().trim().isNotEmpty,
            )
            .join(', ');

    return Scaffold(
      appBar: AppBar(title: const Text('Profile')),
      body: Theme(
        data: Theme.of(context).copyWith(
          cardTheme: CardThemeData(
            elevation: 0,
            margin: EdgeInsets.zero,
            color: Theme.of(context).colorScheme.surfaceContainerLow,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(20),
            ),
          ),
          listTileTheme: ListTileThemeData(
            iconColor: Theme.of(context).colorScheme.primary,
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 18,
              vertical: 6,
            ),
          ),
        ),
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(18),
                child: Row(
                  children: [
                    CircleAvatar(
                      radius: 28,
                      child: Text(
                        (_profile['name']?.toString().isNotEmpty ?? false)
                            ? _profile['name'].toString()[0].toUpperCase()
                            : '?',
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _profile['name']?.toString() ?? 'Resident',
                            style: Theme.of(context).textTheme.titleMedium
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                          const SizedBox(height: 4),
                          Text(_profile['phoneNumber']?.toString() ?? ''),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            Card(
              child: ListTile(
                leading: const Icon(Icons.location_on_outlined),
                title: const Text('Location & profile'),
                subtitle: Text(address.isEmpty ? 'Add your address' : address),
                trailing: IconButton(
                  tooltip: 'Update location and profile',
                  onPressed: _saving ? null : _edit,
                  icon: const Icon(Icons.edit_outlined),
                ),
                onTap: _saving ? null : _edit,
              ),
            ),
            const SizedBox(height: 12),
            Card(
              child: ListTile(
                leading: const Icon(Icons.assignment_outlined),
                title: const Text('My reports'),
                subtitle: const Text(
                  'View missed-pickup and service requests',
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: _saving
                    ? null
                    : () {
                        Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => const ServiceRequestsScreen(),
                          ),
                        );
                      },
              ),
            ),
            const SizedBox(height: 12),
            Card(
              child: ListTile(
                leading: const Icon(Icons.notifications_outlined),
                title: const Text('Notifications & status'),
                subtitle: const Text(
                  'View received alerts, broadcasts, and pickup status',
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: _saving
                    ? null
                    : () {
                        Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => const NotificationCenterScreen(),
                          ),
                        );
                      },
              ),
            ),
            const SizedBox(height: 24),
            Text(
              'Collection reminders',
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 6),
            const Text('Choose how you hear from us when a vehicle is nearby.'),
            const SizedBox(height: 8),
            Card(
              child: Column(
                children: [
                  SwitchListTile(
                    secondary: const Icon(Icons.notifications_outlined),
                    title: const Text('Push notifications'),
                    subtitle: const Text('A reminder on your phone'),
                    value: push,
                    onChanged: _saving
                        ? null
                        : (value) => _preference(value, calls),
                  ),
                  const Divider(height: 1),
                  SwitchListTile(
                    secondary: const Icon(Icons.call_outlined),
                    title: const Text('Automated calls'),
                    subtitle: const Text('A phone call for nearby collection'),
                    value: calls,
                    onChanged: _saving
                        ? null
                        : (value) => _preference(push, value),
                  ),
                ],
              ),
            ),
            if (push && !_pushAllowed)
              ListTile(
                leading: const Icon(Icons.notifications_off_outlined),
                title: const Text('Notifications are blocked on this device'),
                subtitle: const Text(
                  'Allow notifications in your phone settings.',
                ),
                trailing: TextButton(
                  onPressed: openAppSettings,
                  child: const Text('Settings'),
                ),
              ),
            if (_profile['communicationsEnabled'] == false)
              const Padding(
                padding: EdgeInsets.all(12),
                child: Text(
                  'Reminders have been paused by your service administrator.',
                ),
              ),
            const SizedBox(height: 24),
            Card(
              child: ListTile(
                leading: Image.asset(
                  'assets/images/support.png',
                  width: 34,
                  height: 34,
                  fit: BoxFit.contain,
                ),
                title: const Text('WhatsApp support'),
                subtitle: const Text('Get help from the TrashBuddy team'),
                trailing: const Icon(Icons.open_in_new),
                onTap: () async {
                  try {
                    await ApiService.openSupport();
                  } catch (error) {
                    if (mounted) _message(error.toString());
                  }
                },
              ),
            ),
            const SizedBox(height: 20),
            Text(
              'Appearance',
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            Card(
              child: SwitchListTile(
                secondary: Icon(
                  ThemeService().isDarkMode
                      ? Icons.dark_mode_outlined
                      : Icons.light_mode_outlined,
                ),
                title: const Text('Dark theme'),
                subtitle: const Text('Use a darker colour palette'),
                value: ThemeService().isDarkMode,
                onChanged: (_) => ThemeService().toggleTheme(),
              ),
            ),
            if (_checkingBackground || _backgroundStatus != null) ...[
              const SizedBox(height: 24),
              Text(
                'Background reminders',
                style: Theme.of(
                  context,
                ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 6),
              const Text(
                'Battery and background restrictions can delay collection alerts.',
              ),
              const SizedBox(height: 8),
              Card(
                child: Column(
                  children: [
                    if (_checkingBackground)
                      const ListTile(
                        leading: SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                        title: Text('Checking device settings…'),
                      )
                    else ...[
                      ListTile(
                        leading: Icon(
                          _backgroundStatus!.batteryOptimizationDisabled
                              ? Icons.check_circle_outline
                              : Icons.battery_alert_outlined,
                        ),
                        title: const Text('Battery optimization'),
                        subtitle: Text(
                          _backgroundStatus!.batteryOptimizationDisabled
                              ? 'Disabled for Trash Buddy'
                              : 'Enabled for Trash Buddy',
                        ),
                        trailing: _backgroundStatus!.batteryOptimizationDisabled
                            ? null
                            : TextButton(
                                onPressed: BackgroundSettingsService
                                    .openBatterySettings,
                                child: const Text('Change'),
                              ),
                      ),
                      const Divider(height: 1),
                      ListTile(
                        leading: Icon(
                          _backgroundStatus!.backgroundActivityAllowed
                              ? Icons.check_circle_outline
                              : Icons.pause_circle_outline,
                        ),
                        title: const Text('Background activity'),
                        subtitle: Text(
                          _backgroundStatus!.backgroundActivityAllowed
                              ? 'Allowed'
                              : 'Restricted by your device',
                        ),
                        trailing: _backgroundStatus!.backgroundActivityAllowed
                            ? null
                            : TextButton(
                                onPressed: BackgroundSettingsService
                                    .openBackgroundActivitySettings,
                                child: const Text('Change'),
                              ),
                      ),
                      const Divider(height: 1),
                      ListTile(
                        leading: Icon(
                          _backgroundStatus!.fullScreenIntentAllowed
                              ? Icons.check_circle_outline
                              : Icons.fullscreen_outlined,
                        ),
                        title: const Text('Full-screen alerts'),
                        subtitle: Text(
                          _backgroundStatus!.fullScreenIntentAllowed
                              ? 'Allowed'
                              : 'Access is off; alerts may not open over the lock screen',
                        ),
                        trailing: _backgroundStatus!.fullScreenIntentAllowed
                            ? null
                            : TextButton(
                                onPressed: BackgroundSettingsService
                                    .openFullScreenIntentSettings,
                                child: const Text('Change'),
                              ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
            const SizedBox(height: 28),
            OutlinedButton.icon(
              onPressed: _saving ? null : _confirmSignOut,
              icon: const Icon(Icons.logout),
              label: Text(_saving ? 'Please wait…' : 'Sign out'),
            ),
            const SizedBox(height: 20),
          ],
        ),
      ),
    );
  }
}
