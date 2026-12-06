import 'package:flutter/material.dart';

import '../services/api_service.dart';
import '../widgets/create_report_sheet.dart';

class ServiceRequest {
  const ServiceRequest({
    required this.id,
    required this.category,
    required this.status,
    required this.description,
    this.streetName,
    this.locality,
    this.photoUrl,
    this.severity,
    this.duplicateOf,
    this.resolutionNote,
    this.createdAt,
    this.updatedAt,
    this.resolvedAt,
  });

  factory ServiceRequest.fromJson(Map<String, dynamic> json) {
    return ServiceRequest(
      id: json['id']?.toString() ?? '',
      category: json['category']?.toString() ?? 'OTHER',
      status: json['status']?.toString() ?? 'open',
      description: json['description']?.toString() ?? '',
      streetName: _cleanOptional(json['street_name']),
      locality: _cleanOptional(json['locality']),
      photoUrl: _cleanOptional(json['photo_url']),
      severity: _cleanOptional(json['severity']),
      duplicateOf: _cleanOptional(json['duplicate_of']),
      resolutionNote: _cleanOptional(json['resolution_note']),
      createdAt: _parseDate(json['created_at']),
      updatedAt: _parseDate(json['updated_at']),
      resolvedAt: _parseDate(json['resolved_at']),
    );
  }

  final String id;
  final String category;
  final String status;
  final String description;
  final String? streetName;
  final String? locality;
  final String? photoUrl;
  final String? severity;
  final String? duplicateOf;
  final String? resolutionNote;
  final DateTime? createdAt;
  final DateTime? updatedAt;
  final DateTime? resolvedAt;

  String get categoryLabel => switch (category.toUpperCase()) {
    'MISSED_COLLECTION' => 'Missed collection',
    'OVERFLOWING_BIN' => 'Overflowing bin',
    'COLLECTION_ACCESS_ISSUE' => 'Collection access issue',
    'ROUTE_ISSUE' => 'Route issue',
    'OTHER' => 'Other',
    final raw => _formatCode(raw),
  };

  IconData get categoryIcon => switch (category.toUpperCase()) {
    'MISSED_COLLECTION' => Icons.local_shipping_outlined,
    'OVERFLOWING_BIN' => Icons.delete_outline,
    'COLLECTION_ACCESS_ISSUE' => Icons.lock_clock_outlined,
    'ROUTE_ISSUE' => Icons.alt_route_outlined,
    _ => Icons.report_outlined,
  };

  String get statusLabel => switch (status.toLowerCase()) {
    'open' => 'Open',
    'acknowledged' => 'Acknowledged',
    'in_progress' => 'In progress',
    'resolved' => 'Resolved',
    'rejected' => 'Rejected',
    final raw => _formatCode(raw),
  };

  String get locationText => [
    streetName,
    locality,
  ].where((part) => part != null && part.isNotEmpty).join(', ');

  static String? _cleanOptional(dynamic value) {
    final text = value?.toString().trim() ?? '';
    return text.isEmpty ? null : text;
  }

  static DateTime? _parseDate(dynamic value) {
    final raw = value?.toString().trim();
    if (raw == null || raw.isEmpty) return null;
    return DateTime.tryParse(raw)?.toLocal();
  }

  static String _formatCode(String raw) {
    final words = raw
        .trim()
        .toLowerCase()
        .split('_')
        .where((word) => word.isNotEmpty)
        .toList();
    if (words.isEmpty) return 'Report';
    return words
        .map((word) => '${word[0].toUpperCase()}${word.substring(1)}')
        .join(' ');
  }
}

class ServiceRequestsScreen extends StatefulWidget {
  const ServiceRequestsScreen({super.key, this.loadRequests});

  final Future<List<Map<String, dynamic>>> Function()? loadRequests;

  @override
  State<ServiceRequestsScreen> createState() => _ServiceRequestsScreenState();
}

class _ServiceRequestsScreenState extends State<ServiceRequestsScreen> {
  List<ServiceRequest> _requests = const [];
  bool _loading = true;
  bool _refreshing = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<List<Map<String, dynamic>>> _fetchFromBackend() async {
    final response = await ApiService.request(
      'GET',
      '/api/ai/resident/requests',
    );
    final raw = response['data'];
    if (raw is! List) return const [];
    return raw.whereType<Map>().map(Map<String, dynamic>.from).toList();
  }

  Future<void> _load({bool userInitiated = false}) async {
    if (_refreshing) return;
    final hasExisting = _requests.isNotEmpty;
    setState(() {
      if (hasExisting) {
        _refreshing = true;
      } else {
        _loading = true;
      }
      if (!hasExisting) _error = null;
    });

    try {
      final rows = await (widget.loadRequests ?? _fetchFromBackend)();
      final parsed = rows.map(ServiceRequest.fromJson).toList();
      if (!mounted) return;
      setState(() {
        _requests = parsed;
        _error = null;
      });
    } catch (error) {
      if (!mounted) return;
      if (hasExisting && userInitiated) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      } else {
        setState(() => _error = error.toString());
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

  Future<void> _onRefresh() => _load(userInitiated: true);

  Future<void> _openCreateSheet() async {
    final created = await CreateReportSheet.show(context);
    if (created != null && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Ticket created.')),
      );
      await _load(userInitiated: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        title: const Text('My reports'),
        actions: [
          IconButton(
            tooltip: 'New report',
            onPressed: _openCreateSheet,
            icon: const Icon(Icons.add_rounded),
          ),
          IconButton(
            tooltip: 'Refresh reports',
            onPressed: _loading || _refreshing ? null : _onRefresh,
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
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _openCreateSheet,
        icon: const Icon(Icons.edit_note_rounded),
        label: const Text('New report'),
      ),
      body: SafeArea(child: _buildBody(scheme)),
    );
  }

  Widget _buildBody(ColorScheme scheme) {
    if (_loading && _requests.isEmpty) {
      return const Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(),
            SizedBox(height: 14),
            Text('Loading your reports…'),
          ],
        ),
      );
    }

    if (_error != null && _requests.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.cloud_off_outlined, size: 46, color: scheme.error),
              const SizedBox(height: 12),
              Text(
                'Could not load your reports',
                textAlign: TextAlign.center,
                style: Theme.of(
                  context,
                ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 6),
              Text(
                _error!,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 18),
              FilledButton.icon(
                onPressed: _load,
                icon: const Icon(Icons.refresh),
                label: const Text('Try again'),
              ),
            ],
          ),
        ),
      );
    }

    if (_requests.isEmpty) {
      return RefreshIndicator(
        onRefresh: _onRefresh,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(24),
          children: [
            const SizedBox(height: 80),
            Icon(
              Icons.inbox_outlined,
              size: 52,
              color: scheme.onSurfaceVariant,
            ),
            const SizedBox(height: 14),
            Text(
              'No reports yet',
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            Text(
              'Missed-collection and service reports you confirm with TrashBuddy will appear here with status updates.',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: scheme.onSurfaceVariant,
                height: 1.4,
              ),
            ),
            const SizedBox(height: 18),
            Center(
              child: OutlinedButton.icon(
                onPressed: _onRefresh,
                icon: const Icon(Icons.refresh),
                label: const Text('Refresh'),
              ),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _onRefresh,
      child: ListView.separated(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
        itemCount: _requests.length,
        separatorBuilder: (_, _) => const SizedBox(height: 12),
        itemBuilder: (context, index) =>
            _reportCard(_requests[index], scheme),
      ),
    );
  }

  Widget _reportCard(ServiceRequest item, ColorScheme scheme) {
    final createdText = _formatDate(item.createdAt);
    return Card(
      elevation: 0,
      margin: EdgeInsets.zero,
      color: scheme.surfaceContainerLow,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: BorderSide(color: scheme.outlineVariant.withValues(alpha: .55)),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: () => _showDetails(item),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Icon(item.categoryIcon, size: 19, color: scheme.primary),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      item.categoryLabel,
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  _StatusChip(status: item.status, label: item.statusLabel),
                ],
              ),
              if (item.severity != null ||
                  item.photoUrl != null ||
                  item.duplicateOf != null) ...[
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    if (item.severity != null)
                      Chip(
                        visualDensity: VisualDensity.compact,
                        label: Text(
                          'Severity: ${item.severity!.toUpperCase()}',
                        ),
                      ),
                    if (item.photoUrl != null)
                      const Chip(
                        visualDensity: VisualDensity.compact,
                        avatar: Icon(Icons.photo_outlined, size: 15),
                        label: Text('Photo attached'),
                      ),
                    if (item.duplicateOf != null)
                      const Chip(
                        visualDensity: VisualDensity.compact,
                        label: Text('Linked duplicate'),
                      ),
                  ],
                ),
              ],
              const SizedBox(height: 10),
              Text(
                item.description,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(
                  context,
                ).textTheme.bodyMedium?.copyWith(height: 1.38),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Icon(
                    Icons.schedule_outlined,
                    size: 15,
                    color: scheme.onSurfaceVariant,
                  ),
                  const SizedBox(width: 5),
                  Expanded(
                    child: Text(
                      createdText ?? 'Submitted',
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ),
                  if (item.photoUrl != null &&
                    (item.photoUrl!.startsWith('https://') ||
                        item.photoUrl!.startsWith('http://'))) ...[
                  const SizedBox(height: 12),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: Image.network(
                      item.photoUrl!,
                      height: 180,
                      width: double.infinity,
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => const SizedBox.shrink(),
                    ),
                  ),
                ],
                if (item.resolutionNote != null) ...[
                    Icon(
                      Icons.comment_outlined,
                      size: 15,
                      color: scheme.primary,
                    ),
                    const SizedBox(width: 4),
                    Text(
                      'Note',
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: scheme.primary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(width: 6),
                  ],
                  Icon(
                    Icons.chevron_right,
                    size: 18,
                    color: scheme.onSurfaceVariant,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _showDetails(ServiceRequest item) {
    final scheme = Theme.of(context).colorScheme;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheetContext) {
        return SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(item.categoryIcon, color: scheme.primary, size: 22),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        item.categoryLabel,
                        style: Theme.of(sheetContext).textTheme.titleLarge
                            ?.copyWith(fontWeight: FontWeight.w800),
                      ),
                    ),
                    const SizedBox(width: 10),
                    _StatusChip(status: item.status, label: item.statusLabel),
                  ],
                ),
                const SizedBox(height: 16),
                Text(
                  'Description',
                  style: Theme.of(sheetContext).textTheme.labelLarge?.copyWith(
                    color: scheme.onSurfaceVariant,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  item.description,
                  style: Theme.of(
                    sheetContext,
                  ).textTheme.bodyLarge?.copyWith(height: 1.45),
                ),
                if (item.locationText.isNotEmpty) ...[
                  const SizedBox(height: 16),
                  _detailRow(
                    sheetContext,
                    Icons.location_on_outlined,
                    'Location',
                    item.locationText,
                  ),
                ],
                if (item.createdAt != null) ...[
                  const SizedBox(height: 12),
                  _detailRow(
                    sheetContext,
                    Icons.calendar_today_outlined,
                    'Submitted',
                    _formatDate(item.createdAt) ?? '',
                  ),
                ],
                if (item.updatedAt != null &&
                    item.updatedAt != item.createdAt) ...[
                  const SizedBox(height: 12),
                  _detailRow(
                    sheetContext,
                    Icons.update_outlined,
                    'Last updated',
                    _formatDate(item.updatedAt) ?? '',
                  ),
                ],
                if (item.resolvedAt != null) ...[
                  const SizedBox(height: 12),
                  _detailRow(
                    sheetContext,
                    Icons.check_circle_outline,
                    'Resolved',
                    _formatDate(item.resolvedAt) ?? '',
                  ),
                ],
                if (item.photoUrl != null &&
                    (item.photoUrl!.startsWith('https://') ||
                        item.photoUrl!.startsWith('http://'))) ...[
                  const SizedBox(height: 12),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: Image.network(
                      item.photoUrl!,
                      height: 180,
                      width: double.infinity,
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => const SizedBox.shrink(),
                    ),
                  ),
                ],
                if (item.resolutionNote != null) ...[
                  const SizedBox(height: 16),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: scheme.surfaceContainerHighest.withValues(
                        alpha: .65,
                      ),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Update note',
                          style: Theme.of(sheetContext).textTheme.labelLarge
                              ?.copyWith(
                                color: scheme.primary,
                                fontWeight: FontWeight.w800,
                              ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          item.resolutionNote!,
                          style: Theme.of(
                            sheetContext,
                          ).textTheme.bodyMedium?.copyWith(height: 1.4),
                        ),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.tonal(
                    onPressed: () => Navigator.pop(sheetContext),
                    child: const Text('Close'),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _detailRow(
    BuildContext context,
    IconData icon,
    String label,
    String value,
  ) {
    final scheme = Theme.of(context).colorScheme;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 18, color: scheme.onSurfaceVariant),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: scheme.onSurfaceVariant,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 2),
              Text(value, style: Theme.of(context).textTheme.bodyMedium),
            ],
          ),
        ),
      ],
    );
  }

  static String? _formatDate(DateTime? dt) {
    if (dt == null) return null;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final date = DateTime(dt.year, dt.month, dt.day);
    final hour12 = dt.hour % 12 == 0 ? 12 : dt.hour % 12;
    final minute = dt.minute.toString().padLeft(2, '0');
    final period = dt.hour < 12 ? 'AM' : 'PM';
    final timePart = '$hour12:$minute $period';

    if (date == today) {
      return 'Today, $timePart';
    }
    if (date == today.subtract(const Duration(days: 1))) {
      return 'Yesterday, $timePart';
    }
    const months = [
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
    return '${dt.day} ${months[dt.month - 1]} ${dt.year}, $timePart';
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.status, required this.label});

  final String status;
  final String label;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final (bg, fg, icon) = switch (status.toLowerCase()) {
      'open' => (
        isDark ? const Color(0xFF1D3557) : const Color(0xFFE7F0FD),
        isDark ? const Color(0xFF90CAF9) : const Color(0xFF1558B0),
        Icons.fiber_new_outlined,
      ),
      'acknowledged' => (
        isDark ? const Color(0xFF3E2D0F) : const Color(0xFFFFF4DC),
        isDark ? const Color(0xFFFFD54F) : const Color(0xFF9A5B00),
        Icons.mark_email_read_outlined,
      ),
      'in_progress' => (
        isDark ? const Color(0xFF123C38) : const Color(0xFFE0F5F1),
        isDark ? const Color(0xFF80CBC4) : const Color(0xFF00695C),
        Icons.autorenew,
      ),
      'resolved' => (
        isDark ? const Color(0xFF173B1E) : const Color(0xFFE6F4EA),
        isDark ? const Color(0xFF81C784) : const Color(0xFF1E7E34),
        Icons.check_circle_outline,
      ),
      'rejected' => (
        isDark ? const Color(0xFF4A1B1B) : const Color(0xFFFDECEA),
        isDark ? const Color(0xFFEF9A9A) : const Color(0xFFB3261E),
        Icons.cancel_outlined,
      ),
      _ => (
        Theme.of(context).colorScheme.surfaceContainerHighest,
        Theme.of(context).colorScheme.onSurfaceVariant,
        Icons.info_outline,
      ),
    };

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: fg),
          const SizedBox(width: 5),
          Text(
            label,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: fg,
              fontWeight: FontWeight.w800,
            ),
          ),
        ],
      ),
    );
  }
}
