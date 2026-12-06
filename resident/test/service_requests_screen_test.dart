import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:resident_app/screens/profile_screen.dart';
import 'package:resident_app/screens/service_requests_screen.dart';

void main() {
  testWidgets('ProfileScreen shows My reports navigation row', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: ProfileScreen(
          profile: const {
            'name': 'Asha',
            'phoneNumber': '+919876543210',
            'notificationPreference': 'push',
            'address': '12th Main',
            'locality': 'Indiranagar',
          },
          onProfileChanged: (_) {},
        ),
      ),
    );
    await tester.pump();
    expect(find.text('My reports'), findsOneWidget);
    expect(
      find.text('View missed-pickup and service requests'),
      findsOneWidget,
    );
  });

  testWidgets(
    'ServiceRequestsScreen shows loading, statuses, details sheet, and refresh',
    (tester) async {
      var callCount = 0;
      final firstLoad = Completer<List<Map<String, dynamic>>>();

      Future<List<Map<String, dynamic>>> loader() {
        callCount += 1;
        if (callCount == 1) return firstLoad.future;
        return Future.value([
          {
            'id': 'req-1',
            'category': 'MISSED_COLLECTION',
            'status': 'resolved',
            'description':
                'Collection auto skipped 12th Main Road this morning despite dry waste kept outside the gate.',
            'street_name': '12th Main Road',
            'locality': 'Indiranagar',
            'created_at': '2026-12-05T04:00:00.000Z',
            'updated_at': '2026-12-05T07:30:00.000Z',
            'resolved_at': '2026-12-05T07:30:00.000Z',
            'resolution_note': 'Vehicle collected waste at 1:00 PM.',
          },
        ]);
      }

      await tester.pumpWidget(
        MaterialApp(home: ServiceRequestsScreen(loadRequests: loader)),
      );

      expect(find.text('Loading your reports…'), findsOneWidget);

      firstLoad.complete([
        {
          'id': 'req-1',
          'category': 'MISSED_COLLECTION',
          'status': 'in_progress',
          'description':
              'Collection auto skipped 12th Main Road this morning despite dry waste kept outside the gate.',
          'street_name': '12th Main Road',
          'locality': 'Indiranagar',
          'created_at': '2026-12-05T04:00:00.000Z',
          'updated_at': '2026-12-05T05:00:00.000Z',
          'resolution_note': 'Assigned to morning auto.',
        },
        {
          'id': 'req-2',
          'category': 'OVERFLOWING_BIN',
          'status': 'open',
          'description': 'Corner bin is full.',
          'created_at': '2026-12-04T04:00:00.000Z',
        },
      ]);
      await tester.pumpAndSettle();

      expect(find.text('Missed collection'), findsOneWidget);
      expect(find.text('Overflowing bin'), findsOneWidget);
      expect(find.text('In progress'), findsOneWidget);
      expect(find.text('Open'), findsOneWidget);

      // Tap first report to inspect full detail bottom sheet.
      await tester.tap(find.text('Missed collection'));
      await tester.pumpAndSettle();
      expect(find.text('Description'), findsOneWidget);
      expect(find.text('12th Main Road, Indiranagar'), findsOneWidget);
      expect(find.text('Assigned to morning auto.'), findsOneWidget);

      await tester.tap(find.text('Close'));
      await tester.pumpAndSettle();

      // Refresh action updates status from backend.
      await tester.tap(find.byTooltip('Refresh reports'));
      await tester.pumpAndSettle();

      expect(callCount, 2);
      expect(find.text('Resolved'), findsOneWidget);
    },
  );

  testWidgets('ServiceRequestsScreen shows empty and error/retry states', (
    tester,
  ) async {
    var shouldFail = true;
    Future<List<Map<String, dynamic>>> loader() async {
      if (shouldFail) {
        throw Exception('Network unavailable');
      }
      return const [];
    }

    await tester.pumpWidget(
      MaterialApp(home: ServiceRequestsScreen(loadRequests: loader)),
    );
    await tester.pumpAndSettle();

    expect(find.text('Could not load your reports'), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);

    shouldFail = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();

    expect(find.text('No reports yet'), findsOneWidget);
  });
}
