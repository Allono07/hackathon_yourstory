import 'package:driver_tracking_app/screens/rider_requests_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets(
    'RiderRequestsScreen displays pending requests, statuses, and updates state',
    (tester) async {
      final updates = <String>[];

      await tester.pumpWidget(
        MaterialApp(
          home: RiderRequestsScreen(
            loadRequests: () async => [
              {
                'id': 'req-1',
                'category': 'MISSED_COLLECTION',
                'status': 'open',
                'description': 'Morning dry waste auto missed 4th Cross.',
                'street_name': '4th Cross',
                'locality': 'SG Palya',
                'distanceMeters': 42,
                'severity': 'high',
                'created_at': '2026-12-06T01:00:00.000Z',
              },
              {
                'id': 'req-2',
                'category': 'OVERFLOWING_BIN',
                'status': 'in_progress',
                'description': 'Corner bin full near bakery.',
                'street_name': '12th Main',
                'locality': 'SG Palya',
                'created_at': '2026-12-06T01:15:00.000Z',
              },
            ],
            updateRequestStatus: (id, status, {note}) async {
              updates.add('$id:$status');
              return {'id': id, 'status': status};
            },
          ),
        ),
      );

      await tester.pumpAndSettle();

      expect(find.text('Missed collection'), findsOneWidget);
      expect(find.text('Overflowing bin'), findsOneWidget);
      expect(find.text('Open'), findsOneWidget);
      expect(find.text('In progress'), findsNWidgets(2));
      expect(find.text('4th Cross, SG Palya'), findsOneWidget);
      expect(find.text('42 m away'), findsOneWidget);
      expect(find.text('HIGH'), findsOneWidget);

      // Mark first request as In progress -> status updates, 'In progress' button removed from card
      await tester.tap(find.widgetWithText(OutlinedButton, 'In progress').first);
      await tester.pumpAndSettle();
      expect(updates, contains('req-1:in_progress'));
      expect(find.widgetWithText(OutlinedButton, 'In progress'), findsNothing);

      // Mark first request resolved -> removed from pending list
      await tester.tap(find.widgetWithText(FilledButton, 'Mark resolved').first);
      await tester.pumpAndSettle();
      expect(updates, contains('req-1:resolved'));
      expect(find.text('Missed collection'), findsNothing);
      expect(find.text('Overflowing bin'), findsOneWidget);
    },
  );

  testWidgets(
    'RiderRequestsScreen shows empty and error/retry states',
    (tester) async {
      var shouldFail = true;

      await tester.pumpWidget(
        MaterialApp(
          home: RiderRequestsScreen(
            loadRequests: () async {
              if (shouldFail) throw Exception('Network down');
              return [];
            },
          ),
        ),
      );

      await tester.pumpAndSettle();
      expect(find.textContaining('Network down'), findsOneWidget);
      expect(find.text('Retry'), findsOneWidget);

      shouldFail = false;
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();
      expect(find.text('No pending service requests'), findsOneWidget);
    },
  );
}
