import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:resident_app/screens/notification_center_screen.dart';
import 'package:resident_app/screens/profile_screen.dart';
import 'package:resident_app/services/api_service.dart';
import 'package:resident_app/services/notification_center_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    NotificationCenterService.instance.resetUnread();
  });

  testWidgets('ProfileScreen shows Notifications & status navigation row', (
    tester,
  ) async {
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
    expect(find.text('Notifications & status'), findsOneWidget);
    expect(
      find.text('View received alerts, broadcasts, and pickup status'),
      findsOneWidget,
    );
  });

  testWidgets(
    'NotificationCenterScreen renders status, filters, and detail sheet',
    (tester) async {
      final firstLoad = Completer<ResidentNotificationCenterData>();
      var callCount = 0;

      Future<ResidentNotificationCenterData> loader() {
        callCount += 1;
        if (callCount == 1) return firstLoad.future;
        return Future.value(
          ResidentNotificationCenterData(
            status: ResidentCollectionStatusSummary(
              assigned: true,
              riderName: 'Raju',
              vehicleNumber: 'KA01AB1234',
              collectedToday: true,
              completedAtIst: '8:15 AM',
              arrivalWindowLabel: '8:00 AM – 8:30 AM',
              activeRequestsCount: 1,
            ),
            notifications: [
              ResidentNotificationItem(
                id: 'delivery:1',
                source: 'delivery',
                type: 'waste_admin_broadcast',
                title: 'Delay notice for ST Palya',
                body: 'Collection vehicle delayed by 20 mins due to rain.',
                street: 'ST Palya',
                channel: 'waste_admin_broadcast',
                deliveryStatus: 'accepted',
                createdAt: DateTime(2026, 12, 13, 8, 20),
              ),
              ResidentNotificationItem(
                id: 'delivery:2',
                source: 'delivery',
                type: 'waste_collection_street_alert',
                title: 'Waste collection vehicle nearby',
                body: 'Vehicle is 120 m away',
                street: 'ST Palya',
                channel: 'push',
                deliveryStatus: 'accepted',
                createdAt: DateTime(2026, 12, 13, 8, 10),
              ),
            ],
          ),
        );
      }

      await tester.pumpWidget(
        MaterialApp(home: NotificationCenterScreen(loadCenter: loader)),
      );
      expect(find.byType(CircularProgressIndicator), findsOneWidget);

      firstLoad.complete(
        const ResidentNotificationCenterData(
          status: ResidentCollectionStatusSummary(assigned: false),
          notifications: [],
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('No notifications yet'), findsOneWidget);

      await tester.tap(find.byTooltip('Refresh notifications'));
      await tester.pumpAndSettle();

      expect(find.text('Collected today at 8:15 AM'), findsOneWidget);
      expect(find.text('Assigned: KA01AB1234 • Raju'), findsOneWidget);
      expect(find.text('Delay notice for ST Palya'), findsOneWidget);
      expect(find.text('Waste collection vehicle nearby'), findsOneWidget);

      await tester.tap(find.text('Vehicle Alerts'));
      await tester.pumpAndSettle();
      expect(find.text('Delay notice for ST Palya'), findsNothing);
      expect(find.text('Waste collection vehicle nearby'), findsOneWidget);

      await tester.tap(find.text('All'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delay notice for ST Palya'));
      await tester.pumpAndSettle();
      expect(
        find.text('Collection vehicle delayed by 20 mins due to rain.'),
        findsAtLeastNWidgets(2),
      );
    },
  );

  testWidgets('NotificationCenterScreen shows error and retries', (
    tester,
  ) async {
    var shouldFail = true;
    await tester.pumpWidget(
      MaterialApp(
        home: NotificationCenterScreen(
          loadCenter: () async {
            if (shouldFail) throw Exception('Network offline');
            return const ResidentNotificationCenterData(
              status: ResidentCollectionStatusSummary(assigned: false),
              notifications: [],
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('Network offline'), findsOneWidget);

    shouldFail = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('No notifications yet'), findsOneWidget);
  });

  test(
    'NotificationCenterService records local notifications and falls back when /api/me/notifications returns 404',
    () async {
      final service = NotificationCenterService.instance;
      await service.recordIncomingNotification({
        'type': 'waste_collection_completed',
        'title': 'Waste collected on ST Palya',
        'body': 'Collected cleanly.',
        'street': 'ST Palya',
        'timestamp': DateTime.now().toIso8601String(),
      });
      expect(service.unreadCount.value, 1);

      final data = await service.fetch(
        requester: (method, path) async {
          if (path == '/api/me/notifications') {
            throw ApiException('Not found', 404);
          }
          if (path == '/api/ai/resident/vehicle-status') {
            return {
              'data': {
                'assigned': true,
                'fresh': true,
                'status': 'active',
                'distanceMeters': 180,
                'vehicle': {'riderName': 'Raju', 'vehicleNumber': 'KA01Z9999'},
              },
            };
          }
          if (path == '/api/ai/resident/eta') {
            return {
              'data': {
                'estimatedMinutes': 2,
                'historicalWindow': {'label': '8:10 AM – 8:35 AM'},
                'summary': '2 mins away',
              },
            };
          }
          return {
            'data': [
              {
                'id': 'req-9',
                'category': 'MISSED_COLLECTION',
                'status': 'in_progress',
                'description': 'Morning pickup delayed',
                'street_name': 'ST Palya',
                'updated_at': DateTime.now().toIso8601String(),
              },
            ],
          };
        },
      );

      expect(data.fromFallback, isTrue);
      expect(data.status.assigned, isTrue);
      expect(data.status.vehicleNumber, 'KA01Z9999');
      expect(data.status.estimatedMinutes, 2);
      expect(data.status.activeRequestsCount, 1);
      expect(data.notifications.length, 2);

      await service.markAllRead(items: data.notifications);
      expect(service.unreadCount.value, 0);
    },
  );

  testWidgets(
    'NotificationCenterScreen prevents right overflow on narrow screens and supports remove & clear all',
    (tester) async {
      tester.view.physicalSize = const Size(320, 720);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      final older = DateTime.now().subtract(const Duration(minutes: 10));
      final newer = DateTime.now().add(const Duration(minutes: 5));

      Future<ResidentNotificationCenterData> loader() async {
        return ResidentNotificationCenterData(
          status: const ResidentCollectionStatusSummary(assigned: false),
          notifications: [
            ResidentNotificationItem(
              id: 'delivery:overflow',
              source: 'delivery',
              type: 'waste_collection_street_alert',
              title: 'Waste collection vehicle nearby',
              body: 'Vehicle approaching ST Palya',
              street: 'ST Palya',
              channel: 'push',
              deliveryStatus: 'no_device',
              createdAt: older,
            ),
            ResidentNotificationItem(
              id: 'delivery:broadcast',
              source: 'delivery',
              type: 'waste_admin_broadcast',
              title: 'Delay broadcast',
              body: 'Expect 15 min delay',
              channel: 'waste_admin_broadcast',
              deliveryStatus: 'accepted',
              createdAt: older,
            ),
          ],
        );
      }

      await tester.pumpWidget(
        MaterialApp(home: NotificationCenterScreen(loadCenter: loader)),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      expect(find.text('Waste collection vehicle nearby'), findsOneWidget);
      expect(find.text('Delay broadcast'), findsOneWidget);

      await tester.tap(find.byTooltip('Remove notification').first);
      await tester.pumpAndSettle();
      expect(find.text('Waste collection vehicle nearby'), findsNothing);
      expect(find.text('Delay broadcast'), findsOneWidget);

      await tester.tap(find.text('Clear all'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Clear all'));
      await tester.pumpAndSettle();
      expect(find.text('No notifications yet'), findsOneWidget);

      final service = NotificationCenterService.instance;
      final refetched = await service.fetch(
        requester: (_, _) async => {
          'data': {
            'status': {'assigned': false},
            'notifications': [
              {
                'id': 'delivery:old',
                'type': 'waste_admin_broadcast',
                'title': 'Old cleared item',
                'body': 'Should stay hidden',
                'createdAt': older.toUtc().toIso8601String(),
              },
              {
                'id': 'delivery:fresh',
                'type': 'waste_admin_broadcast',
                'title': 'Brand new item',
                'body': 'Arrived after clear all',
                'createdAt': newer.toUtc().toIso8601String(),
              },
            ],
          },
        },
      );
      expect(refetched.notifications.map((e) => e.id).toList(), [
        'delivery:fresh',
      ]);
    },
  );
}
