import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'services/api_service.dart';
import 'services/fcm_service.dart';
import 'services/notification_center_service.dart';
import 'services/theme_service.dart';
import 'screens/login_screen.dart';
import 'screens/home_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setPreferredOrientations(const [
    DeviceOrientation.portraitUp,
  ]);
  await ThemeService().loadTheme();
  await ApiService.initialize();
  runApp(const MyApp());
}

class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: ThemeService(),
    builder: (context, _) => MaterialApp(
      title: 'Trash Buddy',
      themeAnimationDuration: const Duration(milliseconds: 180),
      themeAnimationCurve: Curves.easeInOut,
      debugShowCheckedModeBanner: false,
      themeMode: ThemeService().themeMode,
      theme: _theme(Brightness.light),
      darkTheme: _theme(Brightness.dark),
      home: const AuthWrapper(),
    ),
  );
  ThemeData _theme(Brightness brightness) {
    final isDark = brightness == Brightness.dark;
    final scheme = isDark
        ? const ColorScheme.dark(
            primary: Color(0xFF37A853),
            onPrimary: Colors.white,
            secondary: Color(0xFFFFD600),
            onSecondary: Colors.black,
            surface: Color(0xFF181818),
            onSurface: Colors.white,
            tertiary: Color(0xFFFFD600),
          )
        : const ColorScheme.light(
            primary: Color(0xFF218838),
            onPrimary: Colors.white,
            secondary: Color(0xFFFFD600),
            onSecondary: Colors.black,
            surface: Colors.white,
            onSurface: Color(0xFF151515),
            tertiary: Color(0xFFFFD600),
          );
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: isDark ? const Color(0xFF101410) : Colors.white,
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: scheme.surface,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(16)),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(0, 52),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
        ),
      ),
      appBarTheme: AppBarTheme(
        centerTitle: false,
        backgroundColor: isDark
            ? const Color(0xFF218838)
            : const Color(0xFF218838),
        foregroundColor: Colors.white,
        elevation: 0,
      ),
    );
  }
}

Future<void> showResidentServiceUpdateDialog(
  BuildContext context,
  Map<String, dynamic> data,
) {
  final type = data['type']?.toString() ?? '';
  final isCompleted = type == 'waste_collection_completed';
  final title =
      data['title']?.toString().trim().isNotEmpty == true
          ? data['title'].toString().trim()
          : (isCompleted ? 'Waste collected' : 'TrashBuddy collection update');
  final body =
      data['body']?.toString().trim().isNotEmpty == true
          ? data['body'].toString().trim()
          : (isCompleted
              ? 'Your assigned vehicle has completed collection on your street.'
              : 'There is a waste collection update for your area.');
  final street = data['street']?.toString().trim() ?? '';

  return showDialog<void>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      icon: Icon(
        isCompleted ? Icons.check_circle_outline : Icons.campaign_outlined,
        size: 36,
        color: isCompleted ? const Color(0xFF218838) : const Color(0xFFB4690E),
      ),
      title: Text(title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (street.isNotEmpty) ...[
            Chip(
              label: Text(street),
              visualDensity: VisualDensity.compact,
            ),
            const SizedBox(height: 8),
          ],
          Text(body),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () {
            if (dialogContext.mounted) Navigator.pop(dialogContext);
          },
          child: const Text('Got it'),
        ),
      ],
    ),
  );
}

class AuthWrapper extends StatefulWidget {
  const AuthWrapper({super.key});
  @override
  State<AuthWrapper> createState() => _AuthWrapperState();
}

class _AuthWrapperState extends State<AuthWrapper> with WidgetsBindingObserver {
  StreamSubscription<String?>? _subscription;
  String? _user;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _user = ApiService.currentUserId;
    _subscription = ApiService.authChanges.listen((next) {
      if (!mounted || next == _user) return;
      setState(() => _user = next);
      if (next == null) {
        // Profile and map routes sit above this authentication root.
        // Remove them after rebuilding so a completed sign-out reveals login.
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted || _user != null) return;
          Navigator.of(context).popUntil((route) => route.isFirst);
        });
      }
    });
    FCMService.platform.setMethodCallHandler((call) async {
      if (call.method == 'onNewToken') await FCMService.sync();
      if (!mounted || _user == null) return;
      if (call.method == 'onTruckAlert') {
        final data = Map<String, dynamic>.from(call.arguments as Map);
        unawaited(
          NotificationCenterService.instance.recordIncomingNotification(
            data,
            fallbackType: 'waste_collection_street_alert',
          ),
        );
        if (!mounted) return;
        await showDialog<void>(
          context: context,
          barrierDismissible: false,
          builder: (dialogContext) => AlertDialog(
            title: const Text('Collection vehicle nearby'),
            content: Text(
              data['body']?.toString() ?? 'Your collection vehicle is nearby.',
            ),
            actions: [
              TextButton(
                onPressed: () async {
                  try {
                    await FCMService.platform.invokeMethod('stopAlertService');
                  } catch (_) {}
                  if (dialogContext.mounted) Navigator.pop(dialogContext);
                },
                child: const Text('Dismiss reminder'),
              ),
            ],
          ),
        );
      } else if (call.method == 'onServiceUpdate') {
        final data = Map<String, dynamic>.from(call.arguments as Map);
        unawaited(
          NotificationCenterService.instance.recordIncomingNotification(data),
        );
        if (!mounted) return;
        await showResidentServiceUpdateDialog(context, data);
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _consumeInitialServiceUpdate();
      unawaited(NotificationCenterService.instance.refreshUnreadCount(queryRemote: true));
    });
  }

  Future<void> _consumeInitialServiceUpdate() async {
    if (!mounted || _user == null) return;
    try {
      final raw = await FCMService.platform.invokeMethod<dynamic>('getInitialServiceUpdate');
      if (!mounted || _user == null || raw is! Map) return;
      final data = Map<String, dynamic>.from(raw);
      unawaited(
        NotificationCenterService.instance.recordIncomingNotification(data),
      );
      await showResidentServiceUpdateDialog(context, data);
    } catch (_) {}
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      FCMService.sync();
      unawaited(NotificationCenterService.instance.refreshUnreadCount(queryRemote: true));
    }
  }

  @override
  void dispose() {
    _subscription?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      _user == null ? const LoginScreen() : HomeScreen(key: ValueKey(_user));
}
