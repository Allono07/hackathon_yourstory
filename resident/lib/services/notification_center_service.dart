import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'api_service.dart';

class ResidentNotificationItem {
  const ResidentNotificationItem({
    required this.id,
    required this.source,
    required this.type,
    required this.title,
    required this.body,
    required this.channel,
    required this.deliveryStatus,
    this.street = '',
    this.reason = '',
    this.driverId = '',
    this.requestId,
    this.requestStatus,
    this.createdAt,
  });

  factory ResidentNotificationItem.fromJson(Map<String, dynamic> json) {
    final driverId = json['driverId']?.toString().trim() ?? '';
    var type = json['type']?.toString().trim() ?? 'waste_route_issue';
    if (type == 'waste_route_issue' && driverId == 'admin-broadcast') {
      type = 'waste_admin_broadcast';
    }
    return ResidentNotificationItem(
      id: json['id']?.toString() ??
          '${type}_${json['createdAt'] ?? DateTime.now().toIso8601String()}',
      source: json['source']?.toString() ?? 'delivery',
      type: type,
      title: json['title']?.toString().trim().isNotEmpty == true
          ? json['title'].toString().trim()
          : _defaultTitleFor(type),
      body: json['body']?.toString().trim() ?? '',
      street: json['street']?.toString().trim() ?? '',
      reason: json['reason']?.toString().trim() ?? '',
      driverId: driverId,
      requestId: _cleanOptional(json['requestId']),
      requestStatus: _cleanOptional(json['requestStatus']),
      channel: json['channel']?.toString().trim() ?? 'push',
      deliveryStatus: json['deliveryStatus']?.toString().trim() ?? 'accepted',
      createdAt: _parseDate(json['createdAt']),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'source': source,
    'type': type,
    'title': title,
    'body': body,
    'street': street,
    'reason': reason,
    'driverId': driverId,
    if (requestId != null) 'requestId': requestId,
    if (requestStatus != null) 'requestStatus': requestStatus,
    'channel': channel,
    'deliveryStatus': deliveryStatus,
    'createdAt': createdAt?.toUtc().toIso8601String(),
  };

  final String id;
  final String source;
  final String type;
  final String title;
  final String body;
  final String street;
  final String reason;
  final String driverId;
  final String? requestId;
  final String? requestStatus;
  final String channel;
  final String deliveryStatus;
  final DateTime? createdAt;

  bool get isServiceUpdate =>
      type == 'waste_collection_completed' ||
      type == 'waste_route_issue' ||
      type == 'waste_admin_broadcast' ||
      type == 'service_request_update';

  bool get isProximityAlert =>
      type == 'waste_collection_street_alert' || type == 'automated_call';

  String get categoryLabel => switch (type) {
    'waste_collection_completed' => 'Collected',
    'waste_admin_broadcast' => 'Broadcast',
    'waste_route_issue' => 'Route update',
    'waste_collection_street_alert' => 'Vehicle nearby',
    'automated_call' => 'Auto call',
    'service_request_update' => 'My report',
    _ => 'Update',
  };

  String get statusLabel => switch (deliveryStatus.toLowerCase()) {
    'accepted' => 'Delivered',
    'received' => 'Received',
    'completed' => 'Completed',
    'reported' => 'Reported',
    'failed' => 'Delivery failed',
    'no_device' => 'No active device',
    'skipped' => 'Muted',
    'open' => 'Open',
    'acknowledged' => 'Acknowledged',
    'in_progress' => 'In progress',
    'resolved' => 'Resolved',
    'rejected' => 'Closed',
    final raw => raw.isEmpty ? 'Received' : raw.replaceAll('_', ' '),
  };

  static String _defaultTitleFor(String type) => switch (type) {
    'waste_collection_completed' => 'Waste collected',
    'waste_admin_broadcast' => 'TrashBuddy broadcast',
    'waste_collection_street_alert' => 'Waste collection vehicle nearby',
    'automated_call' => 'Automated collection call',
    'service_request_update' => 'Service request update',
    _ => 'TrashBuddy collection update',
  };

  static String? _cleanOptional(dynamic value) {
    final text = value?.toString().trim() ?? '';
    return text.isEmpty ? null : text;
  }

  static DateTime? _parseDate(dynamic value) {
    final text = value?.toString().trim();
    if (text == null || text.isEmpty) return null;
    return DateTime.tryParse(text)?.toLocal();
  }
}

class ResidentCollectionStatusSummary {
  const ResidentCollectionStatusSummary({
    required this.assigned,
    this.riderName = '',
    this.vehicleNumber = '',
    this.vehicleStatus = 'unassigned',
    this.fresh = false,
    this.distanceMeters,
    this.lastUpdatedAt,
    this.estimatedMinutes,
    this.arrivalWindowLabel,
    this.etaSummary = '',
    this.collectedToday = false,
    this.completedAtIst,
    this.routeIssueToday,
    this.matchingStreets = const [],
    this.activeRequestsCount = 0,
    this.totalRequestsCount = 0,
  });

  factory ResidentCollectionStatusSummary.fromJson(Map<String, dynamic> json) {
    final rawIssue = json['routeIssueToday'];
    return ResidentCollectionStatusSummary(
      assigned: json['assigned'] == true,
      riderName: json['riderName']?.toString() ?? '',
      vehicleNumber: json['vehicleNumber']?.toString() ?? '',
      vehicleStatus: json['vehicleStatus']?.toString() ?? 'unassigned',
      fresh: json['fresh'] == true,
      distanceMeters: (json['distanceMeters'] as num?)?.toDouble(),
      lastUpdatedAt: ResidentNotificationItem._parseDate(json['lastUpdatedAt']),
      estimatedMinutes: (json['estimatedMinutes'] as num?)?.round(),
      arrivalWindowLabel: ResidentNotificationItem._cleanOptional(
        json['arrivalWindowLabel'],
      ),
      etaSummary: json['etaSummary']?.toString() ?? '',
      collectedToday: json['collectedToday'] == true,
      completedAtIst: ResidentNotificationItem._cleanOptional(
        json['completedAtIst'],
      ),
      routeIssueToday: rawIssue is Map
          ? Map<String, dynamic>.from(rawIssue)
          : null,
      matchingStreets: (json['matchingStreets'] is List)
          ? (json['matchingStreets'] as List)
              .map((e) => e.toString())
              .where((e) => e.isNotEmpty)
              .toList()
          : const [],
      activeRequestsCount: (json['activeRequestsCount'] as num?)?.toInt() ?? 0,
      totalRequestsCount: (json['totalRequestsCount'] as num?)?.toInt() ?? 0,
    );
  }

  final bool assigned;
  final String riderName;
  final String vehicleNumber;
  final String vehicleStatus;
  final bool fresh;
  final double? distanceMeters;
  final DateTime? lastUpdatedAt;
  final int? estimatedMinutes;
  final String? arrivalWindowLabel;
  final String etaSummary;
  final bool collectedToday;
  final String? completedAtIst;
  final Map<String, dynamic>? routeIssueToday;
  final List<String> matchingStreets;
  final int activeRequestsCount;
  final int totalRequestsCount;
}

class ResidentNotificationCenterData {
  const ResidentNotificationCenterData({
    required this.status,
    required this.notifications,
    this.fromFallback = false,
  });

  final ResidentCollectionStatusSummary status;
  final List<ResidentNotificationItem> notifications;
  final bool fromFallback;
}

class NotificationCenterService {
  NotificationCenterService._();
  static final NotificationCenterService instance = NotificationCenterService._();

  static const historyKey = 'resident_notification_history';
  static const lastSeenKey = 'resident_notifications_last_seen_at';
  static const dismissedIdsKey = 'resident_dismissed_notification_ids';
  static const clearedAtKey = 'resident_notifications_cleared_at';
  static const _maxLocalItems = 50;
  static const _maxDismissedIds = 200;

  final ValueNotifier<int> unreadCount = ValueNotifier<int>(0);
  final ValueNotifier<int> revision = ValueNotifier<int>(0);

  Future<List<ResidentNotificationItem>> readLocalHistory() async {
    final prefs = await SharedPreferences.getInstance();
    try {
      await prefs.reload();
    } catch (_) {}
    final raw = prefs.getString(historyKey);
    if (raw == null || raw.trim().isEmpty) return const [];
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! List) return const [];
      return decoded
          .whereType<Map>()
          .map((m) => ResidentNotificationItem.fromJson(Map<String, dynamic>.from(m)))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  Future<void> recordIncomingNotification(
    Map<String, dynamic> payload, {
    String? fallbackType,
  }) async {
    final rawDriverId = payload['driverId']?.toString().trim() ?? '';
    var type = payload['type']?.toString().trim() ?? fallbackType ?? 'waste_route_issue';
    if (type == 'waste_route_issue' && rawDriverId == 'admin-broadcast') {
      type = 'waste_admin_broadcast';
    }
    final title = payload['title']?.toString().trim().isNotEmpty == true
        ? payload['title'].toString().trim()
        : ResidentNotificationItem._defaultTitleFor(type);
    final body = payload['body']?.toString().trim() ?? '';
    final createdAt = ResidentNotificationItem._parseDate(payload['timestamp']) ??
        DateTime.now();

    final item = ResidentNotificationItem(
      id: payload['id']?.toString() ?? 'local:${createdAt.millisecondsSinceEpoch}',
      source: 'device',
      type: type,
      title: title,
      body: body,
      street: payload['street']?.toString().trim() ?? '',
      reason: payload['reason']?.toString().trim() ?? '',
      driverId: rawDriverId,
      channel: 'device_push',
      deliveryStatus: 'received',
      createdAt: createdAt,
    );

    final prefs = await SharedPreferences.getInstance();
    final existing = await readLocalHistory();
    final merged = mergeNotifications(const [], [item, ...existing]);
    final trimmed = merged.take(_maxLocalItems).toList();
    await prefs.setString(
      historyKey,
      jsonEncode(trimmed.map((e) => e.toJson()).toList()),
    );
    await refreshUnreadCount(itemsOverride: trimmed);
    revision.value += 1;
  }

  Future<ResidentNotificationCenterData> fetch({
    Future<Map<String, dynamic>> Function(String method, String path)? requester,
  }) async {
    final call = requester ?? ((m, p) => ApiService.request(m, p));
    final localItems = await readLocalHistory();

    try {
      final response = await call('GET', '/api/me/notifications');
      final rawData = response['data'];
      if (rawData is Map) {
        final data = Map<String, dynamic>.from(rawData);
        final statusJson = data['status'] is Map
            ? Map<String, dynamic>.from(data['status'] as Map)
            : <String, dynamic>{};
        final remoteList = (data['notifications'] is List)
            ? (data['notifications'] as List)
                .whereType<Map>()
                .map((m) => ResidentNotificationItem.fromJson(
                      Map<String, dynamic>.from(m),
                    ))
                .toList()
            : <ResidentNotificationItem>[];
        final merged = _filterVisible(
          mergeNotifications(remoteList, localItems),
          await SharedPreferences.getInstance(),
        );
        return ResidentNotificationCenterData(
          status: ResidentCollectionStatusSummary.fromJson(statusJson),
          notifications: merged,
          fromFallback: false,
        );
      }
    } on ApiException catch (error) {
      if (error.status != 404) rethrow;
    }

    // Graceful fallback when connected to an older backend before /api/me/notifications deploy.
    final fallbackResults = await Future.wait([
      call('GET', '/api/ai/resident/vehicle-status').catchError((_) => <String, dynamic>{}),
      call('GET', '/api/ai/resident/eta').catchError((_) => <String, dynamic>{}),
      call('GET', '/api/ai/resident/requests').catchError((_) => <String, dynamic>{}),
    ]);

    final vehicleJson = fallbackResults[0]['data'] is Map
        ? Map<String, dynamic>.from(fallbackResults[0]['data'] as Map)
        : <String, dynamic>{};
    final etaJson = fallbackResults[1]['data'] is Map
        ? Map<String, dynamic>.from(fallbackResults[1]['data'] as Map)
        : <String, dynamic>{};
    final requestsList = fallbackResults[2]['data'] is List
        ? (fallbackResults[2]['data'] as List).whereType<Map>().toList()
        : const <Map>[];

    final vehicleInfo = vehicleJson['vehicle'] is Map
        ? Map<String, dynamic>.from(vehicleJson['vehicle'] as Map)
        : <String, dynamic>{};
    final historical = etaJson['historicalWindow'] is Map
        ? Map<String, dynamic>.from(etaJson['historicalWindow'] as Map)
        : <String, dynamic>{};

    final requestNotifications = requestsList.take(15).map((raw) {
      final r = Map<String, dynamic>.from(raw);
      final status = r['status']?.toString() ?? 'open';
      final category = r['category']?.toString() ?? 'OTHER';
      return ResidentNotificationItem(
        id: 'request:${r['id'] ?? ''}',
        source: 'service_request',
        type: 'service_request_update',
        title: '${_humanCode(category)} • ${_humanCode(status)}',
        body: (r['resolution_note']?.toString().trim().isNotEmpty == true)
            ? r['resolution_note'].toString().trim()
            : (r['description']?.toString().trim() ?? ''),
        street: [r['street_name'], r['locality']]
            .where((v) => v != null && v.toString().trim().isNotEmpty)
            .join(', '),
        reason: r['resolution_note']?.toString().trim() ?? '',
        requestId: r['id']?.toString(),
        requestStatus: status,
        channel: 'service_request',
        deliveryStatus: status,
        createdAt: ResidentNotificationItem._parseDate(
          r['updated_at'] ?? r['created_at'],
        ),
      );
    }).toList();

    final summary = ResidentCollectionStatusSummary(
      assigned: vehicleJson['assigned'] == true,
      riderName: vehicleInfo['riderName']?.toString() ?? '',
      vehicleNumber: vehicleInfo['vehicleNumber']?.toString() ?? '',
      vehicleStatus: vehicleJson['status']?.toString() ?? 'unassigned',
      fresh: vehicleJson['fresh'] == true,
      distanceMeters: (vehicleJson['distanceMeters'] as num?)?.toDouble(),
      lastUpdatedAt: ResidentNotificationItem._parseDate(
        vehicleJson['lastUpdatedAt'],
      ),
      estimatedMinutes: (etaJson['estimatedMinutes'] as num?)?.round(),
      arrivalWindowLabel: ResidentNotificationItem._cleanOptional(
        historical['label'],
      ),
      etaSummary: etaJson['summary']?.toString() ?? '',
      activeRequestsCount: requestsList
          .where((r) => const {'open', 'acknowledged', 'in_progress'}
              .contains(r['status']?.toString().toLowerCase()))
          .length,
      totalRequestsCount: requestsList.length,
    );

    return ResidentNotificationCenterData(
      status: summary,
      notifications: _filterVisible(
        mergeNotifications(requestNotifications, localItems),
        await SharedPreferences.getInstance(),
      ),
      fromFallback: true,
    );
  }

  List<ResidentNotificationItem> _filterVisible(
    List<ResidentNotificationItem> items,
    SharedPreferences prefs,
  ) {
    final clearedAtMs = prefs.getInt(clearedAtKey) ?? 0;
    final dismissedIds = (prefs.getStringList(dismissedIdsKey) ?? const [])
        .toSet();
    return items.where((item) {
      if (dismissedIds.contains(item.id)) return false;
      if (clearedAtMs > 0) {
        final ms = item.createdAt?.millisecondsSinceEpoch ?? 0;
        if (ms <= clearedAtMs) return false;
      }
      return true;
    }).toList();
  }

  Future<void> removeNotification(ResidentNotificationItem item) async {
    final prefs = await SharedPreferences.getInstance();
    final dismissed = List<String>.from(
      prefs.getStringList(dismissedIdsKey) ?? const [],
    );
    dismissed.remove(item.id);
    dismissed.insert(0, item.id);
    if (dismissed.length > _maxDismissedIds) {
      dismissed.removeRange(_maxDismissedIds, dismissed.length);
    }
    await prefs.setStringList(dismissedIdsKey, dismissed);

    final local = await readLocalHistory();
    final itemMs = item.createdAt?.millisecondsSinceEpoch ?? 0;
    final remaining = local.where((loc) {
      if (loc.id == item.id) return false;
      final locMs = loc.createdAt?.millisecondsSinceEpoch ?? 0;
      final sameTuple =
          loc.type == item.type &&
          loc.title.toLowerCase() == item.title.toLowerCase() &&
          (locMs - itemMs).abs() <= 180000;
      return !sameTuple;
    }).toList();

    await prefs.setString(
      historyKey,
      jsonEncode(remaining.map((e) => e.toJson()).toList()),
    );
    await refreshUnreadCount(itemsOverride: _filterVisible(remaining, prefs));
  }

  Future<void> clearAll({List<ResidentNotificationItem>? items}) async {
    final prefs = await SharedPreferences.getInstance();
    var cutoffMs = DateTime.now().millisecondsSinceEpoch;
    if (items != null) {
      for (final item in items) {
        final ms = item.createdAt?.millisecondsSinceEpoch ?? 0;
        if (ms > cutoffMs) cutoffMs = ms;
      }
    }
    await prefs.setInt(clearedAtKey, cutoffMs);
    await prefs.setInt(lastSeenKey, cutoffMs);
    await prefs.remove(historyKey);
    await prefs.remove(dismissedIdsKey);
    unreadCount.value = 0;
  }

  Future<void> markAllRead({List<ResidentNotificationItem>? items}) async {
    final prefs = await SharedPreferences.getInstance();
    var latestMs = DateTime.now().millisecondsSinceEpoch;
    if (items != null) {
      for (final item in items) {
        final ms = item.createdAt?.millisecondsSinceEpoch ?? 0;
        if (ms > latestMs) latestMs = ms;
      }
    }
    await prefs.setInt(lastSeenKey, latestMs);
    unreadCount.value = 0;
  }

  Future<void> refreshUnreadCount({
    List<ResidentNotificationItem>? itemsOverride,
    bool queryRemote = false,
  }) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final lastSeenMs = prefs.getInt(lastSeenKey) ?? 0;
      List<ResidentNotificationItem> items;
      if (itemsOverride != null) {
        items = _filterVisible(itemsOverride, prefs);
      } else if (queryRemote && ApiService.isSignedIn) {
        final data = await fetch();
        items = data.notifications;
      } else {
        items = _filterVisible(await readLocalHistory(), prefs);
      }
      final count = items.where((item) {
        final ms = item.createdAt?.millisecondsSinceEpoch ?? 0;
        return ms > lastSeenMs;
      }).length;
      unreadCount.value = count;
    } catch (_) {}
  }

  void resetUnread() {
    unreadCount.value = 0;
  }

  static List<ResidentNotificationItem> mergeNotifications(
    List<ResidentNotificationItem> remote,
    List<ResidentNotificationItem> local,
  ) {
    final merged = <ResidentNotificationItem>[...remote];
    for (final loc in local) {
      final locMs = loc.createdAt?.millisecondsSinceEpoch ?? 0;
      final duplicate = merged.any((existing) {
        if (existing.id == loc.id) return true;
        final sameType = existing.type == loc.type;
        final sameTitle =
            existing.title.toLowerCase() == loc.title.toLowerCase();
        final existingMs = existing.createdAt?.millisecondsSinceEpoch ?? 0;
        final closeInTime =
            locMs > 0 && existingMs > 0 && (locMs - existingMs).abs() <= 180000;
        return sameType && sameTitle && closeInTime;
      });
      if (!duplicate) {
        merged.add(loc);
      }
    }
    merged.sort((a, b) {
      final aMs = a.createdAt?.millisecondsSinceEpoch ?? 0;
      final bMs = b.createdAt?.millisecondsSinceEpoch ?? 0;
      return bMs.compareTo(aMs);
    });
    return merged;
  }

  static String _humanCode(String raw) {
    final words = raw
        .trim()
        .toLowerCase()
        .split('_')
        .where((w) => w.isNotEmpty)
        .toList();
    if (words.isEmpty) return 'Update';
    return words.map((w) => '${w[0].toUpperCase()}${w.substring(1)}').join(' ');
  }
}
