import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:resident_app/main.dart';

void main() {
  testWidgets(
    'showResidentServiceUpdateDialog renders collection completed notification',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: ElevatedButton(
                onPressed: () => showResidentServiceUpdateDialog(context, {
                  'type': 'waste_collection_completed',
                  'title': 'Waste collected on SG Palya',
                  'body': 'BBMP collection completed on SG Palya: Morning pickup done',
                  'street': 'SG Palya',
                }),
                child: const Text('Trigger'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Trigger'));
      await tester.pumpAndSettle();

      expect(find.byIcon(Icons.check_circle_outline), findsOneWidget);
      expect(find.text('Waste collected on SG Palya'), findsOneWidget);
      expect(find.text('SG Palya'), findsOneWidget);
      expect(
        find.text('BBMP collection completed on SG Palya: Morning pickup done'),
        findsOneWidget,
      );

      await tester.tap(find.text('Got it'));
      await tester.pumpAndSettle();
      expect(find.text('Waste collected on SG Palya'), findsNothing);
    },
  );

  testWidgets(
    'showResidentServiceUpdateDialog renders delay broadcast notification',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: ElevatedButton(
                onPressed: () => showResidentServiceUpdateDialog(context, {
                  'type': 'waste_route_issue',
                  'title': 'TrashBuddy collection update',
                  'body': 'BBMP collection update: Delayed 30 mins due to rain',
                  'street': 'All areas',
                }),
                child: const Text('Trigger'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Trigger'));
      await tester.pumpAndSettle();

      expect(find.byIcon(Icons.campaign_outlined), findsOneWidget);
      expect(find.text('TrashBuddy collection update'), findsOneWidget);
      expect(find.text('All areas'), findsOneWidget);
      expect(
        find.text('BBMP collection update: Delayed 30 mins due to rain'),
        findsOneWidget,
      );
    },
  );
}
