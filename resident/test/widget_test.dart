import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:resident_app/screens/login_screen.dart';

void main() {
  testWidgets(
    'Phone input validates before OTP request and has no debug controls',
    (tester) async {
      await tester.pumpWidget(const MaterialApp(home: LoginScreen()));
      expect(find.text('Send verification code'), findsOneWidget);
      expect(find.text('Device Notification Token'), findsNothing);
      await tester.enterText(find.byType(TextField), '123');
      await tester.tap(find.text('Send verification code'));
      await tester.pump();
      expect(
        find.text('Enter a valid 10-digit mobile number.'),
        findsOneWidget,
      );
    },
  );
}
