import 'package:flutter/material.dart';

Future<void> withLogoutProgress(
  BuildContext context,
  Future<void> Function() action,
) async {
  final navigator = Navigator.of(context, rootNavigator: true);
  final route = DialogRoute<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => const PopScope(
      canPop: false,
      child: AlertDialog(
        content: Row(
          children: [
            SizedBox(
              width: 24,
              height: 24,
              child: CircularProgressIndicator(strokeWidth: 2.5),
            ),
            SizedBox(width: 20),
            Expanded(child: Text('Signing out…')),
          ],
        ),
      ),
    ),
  );
  navigator.push(route);
  try {
    await action();
  } finally {
    if (route.isActive) navigator.removeRoute(route);
  }
}
