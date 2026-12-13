import 'dart:async';
import 'package:flutter/material.dart';

import '../services/notification_center_service.dart';
import 'service_requests_screen.dart';

enum _NotificationFilter { all, updates, alerts }

class NotificationCenterScreen extends StatefulWidget {
  const NotificationCenterScreen({super.key, this.loadCenter});

  final Future<ResidentNotificationCenterData> Function()? loadCenter;

  @override
  State<NotificationCenterScreen> createState() =>
      _NotificationCenterScreenState();
}

class _NotificationCenterScreenState extends State<NotificationCenterScreen> {
  ResidentNotificationCenterData? _data;
  bool _loading = true;
  bool _refreshing = false;
  String? _error;
  _NotificationFilter _filter = _NotificationFilter.all;

  @override
  void initState() {
    super.initState();
    NotificationCenterService.instance.revision.addListener(_onRevision);
    _load();
  }

  @override
  void dispose() {
    NotificationCenterService.instance.revision.removeListener(_onRevision);
    super.dispose();
  }

  void _onRevision() {
    if (mounted) _load(refresh: true);
  }

  Future<void> _load({bool refresh = false}) async {
    if (refresh && _data != null) {
      setState(() {
        _refreshing = true;
        _error = null;
      });
    } else {
      setState(() {
        _loading = true;
        _error = null;
      });
    }

    try {
      final loader =
          widget.loadCenter ?? () => NotificationCenterService.instance.fetch();
      final result = await loader();
      if (!mounted) return;
      setState(() {
        _data = result;
        _error = null;
      });
      if (widget.loadCenter == null) {
        unawaited(
          NotificationCenterService.instance.markAllRead(
            items: result.notifications,
          ),
        );
      }
    } catch (error) {
      if (!mounted) return;
      if (_data == null) {
        setState(() => _error = error.toString());
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(error.toString())),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
          _refreshing = false;
        });
      }
    }
  }

  List<ResidentNotificationItem> _filteredItems(
    List<ResidentNotificationItem> all,
  ) {
    return switch (_filter) {
      _NotificationFilter.all => all,
      _NotificationFilter.updates =>
        all.where((item) => item.isServiceUpdate).toList(),
      _NotificationFilter.alerts =>
        all.where((item) => item.isProximityAlert).toList(),
    };
  }

  Future<void> _removeItem(ResidentNotificationItem item) async {
    final current = _data;
    if (current != null) {
      setState(() {
        _data = ResidentNotificationCenterData(
          status: current.status,
          notifications:
              current.notifications.where((e) => e.id != item.id).toList(),
          fromFallback: current.fromFallback,
        );
      });
    }
    await NotificationCenterService.instance.removeNotification(item);
  }

  Future<void> _confirmClearAll() async {
    final current = _data;
    if (current == null || current.notifications.isEmpty) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Clear all notifications?'),
        content: const Text(
          'This removes all current notifications from your list. New updates will still appear here.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Clear all'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await NotificationCenterService.instance.clearAll(
      items: current.notifications,
    );
    if (!mounted) return;
    setState(() {
      _data = ResidentNotificationCenterData(
        status: current.status,
        notifications: const [],
        fromFallback: current.fromFallback,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final items = _data == null
        ? const <ResidentNotificationItem>[]
        : _filteredItems(_data!.notifications);
    final hasAnyNotifications = (_data?.notifications.isNotEmpty ?? false);

    return Scaffold(
      appBar: AppBar(
        title: const Text('Notifications & status'),
        actions: [
          if (hasAnyNotifications)
            TextButton(
              onPressed: (_loading || _refreshing) ? null : _confirmClearAll,
              style: TextButton.styleFrom(foregroundColor: Colors.white),
              child: const Text(
                'Clear all',
                style: TextStyle(fontWeight: FontWeight.w700),
              ),
            ),
          IconButton(
            tooltip: 'Refresh notifications',
            onPressed: (_loading || _refreshing)
                ? null
                : () => _load(refresh: true),
            icon: _refreshing
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: _loading && _data == null
            ? const Center(child: CircularProgressIndicator())
            : _error != null && _data == null
            ? _buildErrorState(context)
            : RefreshIndicator(
                onRefresh: () => _load(refresh: true),
                child: ListView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 28),
                  children: [
                    if (_data != null) _buildStatusCard(context, _data!.status),
                    const SizedBox(height: 16),
                    _buildFilterRow(context),
                    const SizedBox(height: 12),
                    if (items.isEmpty)
                      _buildEmptyState(context)
                    else
                      ...items.map((item) => _buildNotificationCard(context, item)),
                  ],
                ),
              ),
      ),
    );
  }

  Widget _buildErrorState(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.cloud_off_outlined, size: 48),
            const SizedBox(height: 12),
            Text(
              _error ?? 'Could not load notifications.',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 16),
            FilledButton.icon(
              onPressed: () => _load(),
              icon: const Icon(Icons.refresh),
              label: const Text('Try again'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildStatusCard(
    BuildContext context,
    ResidentCollectionStatusSummary status,
  ) {
    final scheme = Theme.of(context).colorScheme;
    final hasIssueToday = status.routeIssueToday != null;
    final Color accentColor;
    final IconData statusIcon;
    final String headline;

    if (!status.assigned) {
      accentColor = scheme.onSurfaceVariant;
      statusIcon = Icons.local_shipping_outlined;
      headline = 'No vehicle assigned yet';
    } else if (status.collectedToday) {
      accentColor = const Color(0xFF1F7A33);
      statusIcon = Icons.check_circle_outline;
      headline = status.completedAtIst != null
          ? 'Collected today at ${status.completedAtIst}'
          : 'Collected today';
    } else if (hasIssueToday) {
      accentColor = const Color(0xFFB4690E);
      statusIcon = Icons.warning_amber_rounded;
      headline = 'Route issue reported today';
    } else if (status.fresh) {
      accentColor = scheme.primary;
      statusIcon = Icons.local_shipping;
      final etaPart = status.estimatedMinutes != null
          ? ' • approx. ${status.estimatedMinutes} min'
          : '';
      headline = 'Vehicle active nearby$etaPart';
    } else {
      accentColor = scheme.primary;
      statusIcon = Icons.schedule;
      headline = 'Scheduled for today';
    }

    final vehicleLine = [
      if (status.vehicleNumber.isNotEmpty) status.vehicleNumber,
      if (status.riderName.isNotEmpty) status.riderName,
    ].join(' • ');

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest.withValues(alpha: .65),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: accentColor.withValues(alpha: .28)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: accentColor.withValues(alpha: .14),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(statusIcon, color: accentColor),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      "Today's service status",
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                    Text(
                      headline,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: accentColor,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (vehicleLine.isNotEmpty ||
              status.arrivalWindowLabel != null ||
              status.distanceMeters != null ||
              status.routeIssueToday?['note']?.toString().isNotEmpty == true) ...[
            const SizedBox(height: 12),
            const Divider(height: 1),
            const SizedBox(height: 10),
          ],
          if (vehicleLine.isNotEmpty)
            _statusRow(context, Icons.directions_car_outlined, 'Assigned: $vehicleLine'),
          if (status.fresh && status.distanceMeters != null)
            _statusRow(
              context,
              Icons.near_me_outlined,
              'Distance: ${status.distanceMeters!.round()} m away',
            ),
          if (status.arrivalWindowLabel != null)
            _statusRow(
              context,
              Icons.access_time,
              'Typical window: ${status.arrivalWindowLabel}',
            ),
          if (status.routeIssueToday?['note']?.toString().trim().isNotEmpty == true)
            _statusRow(
              context,
              Icons.info_outline,
              'Issue note: ${status.routeIssueToday!['note']}',
            ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => const ServiceRequestsScreen(),
                    ),
                  ),
                  icon: const Icon(Icons.assignment_outlined, size: 18),
                  label: Text(
                    status.activeRequestsCount > 0
                        ? 'My reports (${status.activeRequestsCount} active)'
                        : 'My reports',
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _statusRow(BuildContext context, IconData icon, String text) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 16, color: scheme.onSurfaceVariant),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFilterRow(BuildContext context) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        ChoiceChip(
          label: const Text('All'),
          selected: _filter == _NotificationFilter.all,
          onSelected: (_) => setState(() => _filter = _NotificationFilter.all),
        ),
        ChoiceChip(
          label: const Text('Updates & Broadcasts'),
          selected: _filter == _NotificationFilter.updates,
          onSelected: (_) =>
              setState(() => _filter = _NotificationFilter.updates),
        ),
        ChoiceChip(
          label: const Text('Vehicle Alerts'),
          selected: _filter == _NotificationFilter.alerts,
          onSelected: (_) =>
              setState(() => _filter = _NotificationFilter.alerts),
        ),
      ],
    );
  }

  Widget _buildEmptyState(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 42, horizontal: 16),
      child: Column(
        children: [
          Icon(
            Icons.notifications_none_outlined,
            size: 52,
            color: scheme.onSurfaceVariant,
          ),
          const SizedBox(height: 12),
          Text(
            'No notifications yet',
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            'Vehicle proximity alerts, collection completions, route delays, and broadcasts will appear here.',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildNotificationCard(
    BuildContext context,
    ResidentNotificationItem item,
  ) {
    final scheme = Theme.of(context).colorScheme;
    final visual = _visualFor(context, item);

    return Dismissible(
      key: ValueKey('notif_${item.id}'),
      direction: DismissDirection.endToStart,
      onDismissed: (_) => unawaited(_removeItem(item)),
      background: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        alignment: Alignment.centerRight,
        decoration: BoxDecoration(
          color: scheme.errorContainer,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Icon(Icons.delete_outline, color: scheme.onErrorContainer),
      ),
      child: Card(
        margin: const EdgeInsets.only(bottom: 10),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: () => _showDetailsSheet(context, item, visual),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: visual.color.withValues(alpha: .14),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Icon(visual.icon, color: visual.color, size: 22),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 2,
                                  ),
                                  decoration: BoxDecoration(
                                    color: visual.color.withValues(alpha: .12),
                                    borderRadius: BorderRadius.circular(99),
                                  ),
                                  child: Text(
                                    item.categoryLabel,
                                    style: Theme.of(context).textTheme.labelSmall
                                        ?.copyWith(
                                          color: visual.color,
                                          fontWeight: FontWeight.w700,
                                        ),
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 2,
                                  ),
                                  decoration: BoxDecoration(
                                    color: scheme.surfaceContainerHighest,
                                    borderRadius: BorderRadius.circular(99),
                                  ),
                                  child: Text(
                                    item.statusLabel,
                                    style: Theme.of(context).textTheme.labelSmall
                                        ?.copyWith(
                                          color: scheme.onSurfaceVariant,
                                        ),
                                  ),
                                ),
                                if (item.createdAt != null)
                                  Text(
                                    _formatTimestamp(item.createdAt!),
                                    style: Theme.of(context).textTheme.labelSmall
                                        ?.copyWith(
                                          color: scheme.onSurfaceVariant,
                                        ),
                                  ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 4),
                          IconButton(
                            tooltip: 'Remove notification',
                            onPressed: () => unawaited(_removeItem(item)),
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(
                              minWidth: 26,
                              minHeight: 26,
                            ),
                            visualDensity: VisualDensity.compact,
                            icon: Icon(
                              Icons.close,
                              size: 17,
                              color: scheme.onSurfaceVariant,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        item.title,
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      if (item.body.isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Text(
                          item.body,
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(color: scheme.onSurfaceVariant),
                        ),
                      ],
                      if (item.street.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            Icon(
                              Icons.location_on_outlined,
                              size: 14,
                              color: scheme.onSurfaceVariant,
                            ),
                            const SizedBox(width: 4),
                            Expanded(
                              child: Text(
                                item.street,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.labelSmall
                                    ?.copyWith(color: scheme.onSurfaceVariant),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _showDetailsSheet(
    BuildContext context,
    ResidentNotificationItem item,
    _NotificationVisual visual,
  ) {
    final scheme = Theme.of(context).colorScheme;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheetContext) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 20, 20, 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(visual.icon, color: visual.color, size: 28),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    item.title,
                    style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                Chip(label: Text(item.categoryLabel)),
                Chip(label: Text('Status: ${item.statusLabel}')),
                if (item.street.isNotEmpty) Chip(label: Text(item.street)),
              ],
            ),
            const SizedBox(height: 12),
            if (item.body.isNotEmpty)
              Text(
                item.body,
                style: Theme.of(sheetContext).textTheme.bodyLarge,
              ),
            if (item.reason.isNotEmpty && item.reason != item.body) ...[
              const SizedBox(height: 10),
              Text(
                'Note: ${item.reason}',
                style: Theme.of(sheetContext).textTheme.bodyMedium?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ],
            if (item.createdAt != null) ...[
              const SizedBox(height: 12),
              Text(
                'Received: ${_formatTimestamp(item.createdAt!, full: true)}',
                style: Theme.of(sheetContext).textTheme.bodySmall?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ],
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () {
                      Navigator.pop(sheetContext);
                      unawaited(_removeItem(item));
                    },
                    icon: const Icon(Icons.delete_outline),
                    label: const Text('Remove'),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: FilledButton(
                    onPressed: () => Navigator.pop(sheetContext),
                    child: const Text('Close'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  _NotificationVisual _visualFor(
    BuildContext context,
    ResidentNotificationItem item,
  ) {
    final scheme = Theme.of(context).colorScheme;
    return switch (item.type) {
      'waste_collection_completed' => const _NotificationVisual(
        Icons.check_circle_outline,
        Color(0xFF1F7A33),
      ),
      'waste_admin_broadcast' => const _NotificationVisual(
        Icons.campaign_outlined,
        Color(0xFF1565C0),
      ),
      'waste_route_issue' => const _NotificationVisual(
        Icons.warning_amber_rounded,
        Color(0xFFB4690E),
      ),
      'automated_call' => const _NotificationVisual(
        Icons.call_outlined,
        Color(0xFF00796B),
      ),
      'service_request_update' => const _NotificationVisual(
        Icons.assignment_turned_in_outlined,
        Color(0xFF6A1B9A),
      ),
      _ => _NotificationVisual(Icons.local_shipping_outlined, scheme.primary),
    };
  }

  String _formatTimestamp(DateTime dt, {bool full = false}) {
    final now = DateTime.now();
    final hour12 = dt.hour % 12 == 0 ? 12 : dt.hour % 12;
    final minute = dt.minute.toString().padLeft(2, '0');
    final period = dt.hour >= 12 ? 'PM' : 'AM';
    final timePart = '$hour12:$minute $period';

    final sameDay =
        dt.year == now.year && dt.month == now.month && dt.day == now.day;
    if (sameDay && !full) return timePart;

    final months = const [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    final datePart = '${months[dt.month - 1]} ${dt.day}';
    return sameDay ? 'Today, $timePart' : '$datePart, $timePart';
  }
}

class _NotificationVisual {
  const _NotificationVisual(this.icon, this.color);

  final IconData icon;
  final Color color;
}
