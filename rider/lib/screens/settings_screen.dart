import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/auth_service.dart';
import '../providers/driver_provider.dart';
import '../services/theme_service.dart';
import 'current_location_map.dart';
import 'rider_requests_screen.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});
  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final _form = GlobalKey<FormState>();
  late final TextEditingController _id;
  late final TextEditingController _url;
  bool _saving = false;
  @override
  void initState() {
    super.initState();
    final rider = context.read<DriverProvider>();
    _id = TextEditingController(text: rider.driverId);
    _url = TextEditingController(text: rider.backendUrl);
  }

  @override
  void dispose() {
    _id.dispose();
    _url.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    final rider = context.read<DriverProvider>();
    if (rider.isTracking) return;
    setState(() => _saving = true);
    try {
      await rider.setDriverId(_id.text.trim());
      await rider.setBackendUrl(
        _url.text.trim().replaceAll(RegExp(r'/+$'), ''),
      );
      if (mounted) Navigator.pop(context);
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Could not save settings. Please retry.'),
          ),
        );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tracking = context.watch<DriverProvider>().isTracking;
    return Scaffold(
      appBar: AppBar(title: const Text('Profile & settings')),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Form(
            key: _form,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  'Appearance',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                ),
                AnimatedBuilder(
                  animation: ThemeService(),
                  builder: (context, _) => SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    secondary: const Icon(Icons.dark_mode_outlined),
                    title: const Text('Dark theme'),
                    value: ThemeService().isDarkMode,
                    onChanged: (_) => ThemeService().toggleTheme(),
                  ),
                ),

                const Divider(height: 32),
                Card(
                  child: ListTile(
                    leading: const Icon(Icons.assignment_outlined),
                    title: const Text('Assigned pending requests'),
                    subtitle: const Text(
                      'View open requests assigned to you and their status',
                    ),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () {
                      Navigator.of(context).push(
                        MaterialPageRoute(
                          builder: (_) => const RiderRequestsScreen(),
                        ),
                      );
                    },
                  ),
                ),
                const SizedBox(height: 8),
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
                        final number = await AuthService.supportWhatsapp();
                        if (number == null)
                          throw Exception(
                            'Support WhatsApp number is not configured yet.',
                          );
                        final uri = Uri.parse(
                          'https://wa.me/$number?text=Hi%2C%20I%20need%20help%20with%20TrashBuddy.',
                        );
                        if (!await launchUrl(
                          uri,
                          mode: LaunchMode.externalApplication,
                        ))
                          throw Exception('Could not open WhatsApp.');
                      } catch (error) {
                        if (!mounted) return;
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(content: Text(error.toString())),
                        );
                      }
                    },
                  ),
                ),
                const Divider(height: 32),
                const Text(
                  'Rider details',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 16),
                if (tracking)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 20),
                    child: Text(
                      'Stop location sharing before editing your settings.',
                    ),
                  ),
                TextFormField(
                  controller: _id,
                  enabled: !tracking && !_saving,
                  decoration: const InputDecoration(
                    labelText: 'Rider ID',
                    prefixIcon: Icon(Icons.badge_outlined),
                  ),
                  validator: (value) => value == null || value.trim().isEmpty
                      ? 'Enter your assigned Rider ID'
                      : null,
                ),
                const SizedBox(height: 24),
                ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  leading: const Icon(Icons.cloud_outlined),
                  title: const Text('Connection settings'),
                  children: [
                    TextFormField(
                      controller: _url,
                      enabled: !tracking && !_saving,
                      keyboardType: TextInputType.url,
                      autocorrect: false,
                      decoration: const InputDecoration(
                        labelText: 'Backend URL',
                        prefixIcon: Icon(Icons.cloud_outlined),
                      ),
                      validator: (value) {
                        final uri = Uri.tryParse(value?.trim() ?? '');
                        return uri == null ||
                                !['https', 'http'].contains(uri.scheme) ||
                                uri.host.isEmpty ||
                                uri.userInfo.isNotEmpty ||
                                uri.hasQuery ||
                                uri.hasFragment
                            ? 'Enter a valid server URL'
                            : null;
                      },
                    ),
                    const SizedBox(height: 12),
                    const Text(
                      'Changing the server requires signing out and signing in again.',
                      style: TextStyle(color: Colors.grey),
                    ),
                  ],
                ),
                const SizedBox(height: 28),
                FilledButton.icon(
                  onPressed: tracking || _saving ? null : _save,
                  icon: const Icon(Icons.check),
                  label: Text(_saving ? 'Saving…' : 'Save settings'),
                ),
                const SizedBox(height: 28),
                const CurrentLocationMap(),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
