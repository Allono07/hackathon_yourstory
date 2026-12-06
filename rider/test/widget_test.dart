import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:driver_tracking_app/screens/login_screen.dart';

void main() {
  testWidgets('Rider login validates an incomplete phone number', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: LoginScreen()));
    await tester.ensureVisible(find.text('Get OTP'));
    await tester.tap(find.text('Get OTP'));
    await tester.pump();
    expect(find.text('Please enter a valid 10-digit phone number'), findsOneWidget);
  });
}
