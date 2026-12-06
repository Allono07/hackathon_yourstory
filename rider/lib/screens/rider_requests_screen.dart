import 'dart:async';

import 'package:flutter/material.dart';

import '../services/auth_service.dart';

class RiderServiceRequest {
  const RiderServiceRequest({
    required this.id,
    required this.category,
    required this.status,
    required this.description,
    this.streetName,
    this.locality,
    this.photoUrl,
    this.severity,
    this.distanceMeters,
    this.resolutionNote,
    this.createdAt,
  });

  factory RiderServiceRequest.fromJson(Map<String, dynamic> json) {
    final rawDist = json['distanceMeters'];
    return RiderServiceRequest(
      id: json['id']?.toString() ?? '',
      category: json['category']?.toString() ?? 'OTHER',
      status: json['status']?.toString() ?? 'open',
      description: json['description']?.toString() ?? '',
      streetName: _clean(json['street_name']),
      locality: _clean(json['locality']),
      photoUrl: _clean(json['photo_url']),
      severity: _clean(json['severity']),
      distanceMeters: rawDist is num ? rawDist.round() : null,
      resolutionNote: _clean(json['resolution_note']),
      createdAt: DateTime.tryParse(
        json['created_at']?.toString().trim() ?? '',
      )?.toLocal(),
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
  final int? distanceMeters;
  final String? resolutionNote;
  final DateTime? createdAt;

  String? get distanceLabel {
    final d = distanceMeters;
    if (d == null) return null;
    return d < 1000 ? '$d m away' : '${(d / 1000).toStringAsFixed(1)} km away';
  }

  String get categoryLabel => switch (category.toUpperCase()) {
    'MISSED_COLLECTION' => 'Missed collection',
    'OVERFLOWING_BIN' => 'Overflowing bin',
    'COLLECTION_ACCESS_ISSUE' => 'Collection access issue',
    'ROUTE_ISSUE' => 'Route issue',
    'OTHER' => 'Other',
    final raw => _titleCase(raw),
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
    final raw => _titleCase(raw),
  };

  String get locationText => [
    streetName,
    locality,
  ].where((part) => part != null && part.isNotEmpty).join(', ');

  RiderServiceRequest copyWith({String? status, String? resolutionNote}) {
    return RiderServiceRequest(
      id: id,
      category: category,
      status: status ?? this.status,
      description: description,
      streetName: streetName,
      locality: locality,
      photoUrl: photoUrl,
      severity: severity,
      distanceMeters: distanceMeters,
      resolutionNote: resolutionNote ?? this.resolutionNote,
      createdAt: createdAt,
    );
  }

  static String? _clean(dynamic value) {
    final text = value?.toString().trim() ?? '';
    return text.isEmpty ? null : text;
  }

  static String _titleCase(String raw) {
    final words = raw
        .trim()
        .toLowerCase()
        .split('_')
        .where((w) => w.isNotEmpty)
        .toList();
    if (words.isEmpty) return 'Request';
    return words.map((w) => '${w[0].toUpperCase()}${w.substring(1)}').join(' ');
  }
}

class RiderRequestsScreen extends StatefulWidget {
  const RiderRequestsScreen({
    super.key,
    this.loadRequests,
    this.updateRequestStatus,
  });

  final Future<List<Map<String, dynamic>>> Function()? loadRequests;
  final Future<Map<String, dynamic>> Function(
    String requestId,
    String status, {
    String? note,
  })?
  updateRequestStatus;

  @override
  State<RiderRequestsScreen> createState() => _RiderRequestsScreenState();
}

class _RiderRequestsScreenState extends State<RiderRequestsScreen> {
  List<RiderServiceRequest> _requests = const [];
  final Set<String> _updatingIds = <String>{};
  bool _loading = true;
  bool _refreshing = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<List<Map<String, dynamic>>> _fetchFromBackend() async {
    final response = await AuthService.request('GET', '/api/ai/rider/requests');
    final raw = response['data'];
    if (raw is! List) return const [];
    return raw.whereType<Map>().map(Map<String, dynamic>.from).toList();
  }

  Future<Map<String, dynamic>> _patchStatusOnBackend(
    String requestId,
    String status, {
    String? note,
  }) async {
    final response = await AuthService.request(
      'PATCH',
      '/api/ai/rider/requests/${Uri.encodeComponent(requestId)}',
      {
        'status': status,
        if (note != null && note.trim().isNotEmpty) 'resolutionNote': note.trim(),
      },
    );
    final data = response['data'];
    if (data is! Map) {
      throw const RiderApiException(
        'Could not verify that the status update was saved.',
      );
    }
    return Map<String, dynamic>.from(data);
  }

  Future<void> _load() async {
    if (_refreshing) return;
    final hasExisting = _requests.isNotEmpty;
    setState(() {
      if (hasExisting) {
        _refreshing = true;
      } else {
        _loading = true;
      }
      _error = null;
    });
    try {
      final rows = await (widget.loadRequests ?? _fetchFromBackend)();
      if (!mounted) return;
      setState(() {
        _requests = rows.map(RiderServiceRequest.fromJson).toList();
        _loading = false;
        _refreshing = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.toString();
        _loading = false;
        _refreshing = false;
      });
    }
  }

  Future<void> _setStatus(
    RiderServiceRequest item,
    String nextStatus, {
    String? note,
  }) async {
    if (_updatingIds.contains(item.id)) return;
    setState(() => _updatingIds.add(item.id));
    try {
      final saved = await (widget.updateRequestStatus ?? _patchStatusOnBackend)(
        item.id,
        nextStatus,
        note: note,
      );
      if (!mounted) return;
      final confirmedStatus = saved['status']?.toString() ?? nextStatus;
      setState(() {
        if (confirmedStatus == 'resolved') {
          _requests = _requests.where((r) => r.id != item.id).toList();
        } else {
          _requests = _requests
              .map(
                (r) => r.id == item.id
                    ? r.copyWith(
                        status: confirmedStatus,
                        resolutionNote:
                            saved['resolution_note']?.toString() ??
                            r.resolutionNote,
                      )
                    : r,
              )
              .toList();
        }
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            confirmedStatus == 'resolved'
                ? 'Request marked as resolved.'
                : 'Request marked as in progress.',
          ),
        ),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(error.toString()),
          backgroundColor: Colors.red.shade700,
        ),
      );
    } finally {
      if (mounted) {
        setState(() => _updatingIds.remove(item.id));
      }
    }
  }

  void _openDetails(RiderServiceRequest item) {
    final noteController = TextEditingController(
      text: item.resolutionNote ?? '',
    );
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheetContext) {
        final scheme = Theme.of(sheetContext).colorScheme;
        final isInProgress = item.status.toLowerCase() == 'in_progress';
        return Padding(
          padding: EdgeInsets.fromLTRB(
            20,
            4,
            20,
            24 + MediaQuery.of(sheetContext).viewInsets.bottom,
          ),
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    Icon(item.categoryIcon, color: scheme.primary),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        item.categoryLabel,
                        style: Theme.of(sheetContext).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w800),
                      ),
                    ),
                    _StatusBadge(status: item.status, label: item.statusLabel),
                  ],
                ),
                if (item.locationText.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Icon(
                        Icons.location_on_outlined,
                        size: 16,
                        color: scheme.onSurfaceVariant,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          item.locationText,
                          style: Theme.of(sheetContext).textTheme.bodySmall,
                        ),
                      ),
                    ],
                  ),
                ],
                if (item.createdAt != null) ...[
                  const SizedBox(height: 6),
                  Text(
                    'Reported ${_formatDate(item.createdAt!)}',
                    style: Theme.of(sheetContext).textTheme.labelSmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                ],
                const SizedBox(height: 14),
                Text(
                  item.description,
                  style: Theme.of(
                    sheetContext,
                  ).textTheme.bodyMedium?.copyWith(height: 1.4),
                ),
                if (item.photoUrl != null &&
                    (item.photoUrl!.startsWith('https://') ||
                        item.photoUrl!.startsWith('http://'))) ...[
                  const SizedBox(height: 12),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Image.network(
                      item.photoUrl!,
                      height: 180,
                      width: double.infinity,
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => const SizedBox.shrink(),
                    ),
                  ),
                ],
                const SizedBox(height: 16),
                TextField(
                  controller: noteController,
                  maxLines: 2,
                  maxLength: 300,
                  decoration: const InputDecoration(
                    labelText: 'Update note (optional)',
                    hintText: 'e.g. Collected on second round',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    if (!isInProgress) ...[
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () {
                            Navigator.of(sheetContext).pop();
                            unawaited(
                              _setStatus(
                                item,
                                'in_progress',
                                note: noteController.text,
                              ),
                            );
                          },
                          icon: const Icon(Icons.play_arrow_rounded),
                          label: const Text('In progress'),
                        ),
                      ),
                      const SizedBox(width: 10),
                    ],
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: () {
                          Navigator.of(sheetContext).pop();
                          unawaited(
                            _setStatus(
                              item,
                              'resolved',
                              note: noteController.text,
                            ),
                          );
                        },
                        icon: const Icon(Icons.check_rounded),
                        label: const Text('Resolve'),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    ).whenComplete(noteController.dispose);
  }

  static String _formatDate(DateTime date) {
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
    final h = date.hour % 12 == 0 ? 12 : date.hour % 12;
    final m = date.minute.toString().padLeft(2, '0');
    final suffix = date.hour >= 12 ? 'PM' : 'AM';
    return '${date.day} ${months[date.month - 1]} ${date.year}, $h:$m $suffix';
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Assigned pending requests'),
        actions: [
          IconButton(
            tooltip: 'Refresh',
            onPressed: _loading || _refreshing ? null : _load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(child: _buildBody(scheme)),
    );
  }

  Widget _buildBody(ColorScheme scheme) {
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_error != null && _requests.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.error_outline, size: 48, color: scheme.error),
              const SizedBox(height: 12),
              Text(
                _error!,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _load,
                icon: const Icon(Icons.refresh),
                label: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    }
    if (_requests.isEmpty) {
      return RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(28),
          children: [
            const SizedBox(height: 64),
            Icon(
              Icons.task_alt_rounded,
              size: 56,
              color: scheme.primary.withValues(alpha: .75),
            ),
            const SizedBox(height: 14),
            Text(
              'No pending service requests',
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            Text(
              'Open or in-progress resident requests assigned to your rider account will show up here.',
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(color: scheme.onSurfaceVariant),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        itemCount: _requests.length,
        separatorBuilder: (_, _) => const SizedBox(height: 10),
        itemBuilder: (context, index) {
          final item = _requests[index];
          final busy = _updatingIds.contains(item.id);
          final isInProgress = item.status.toLowerCase() == 'in_progress';
          return Card(
            margin: EdgeInsets.zero,
            child: InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: () => _openDetails(item),
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(
                          item.categoryIcon,
                          size: 20,
                          color: scheme.primary,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            item.categoryLabel,
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w800),
                          ),
                        ),
                        _StatusBadge(
                          status: item.status,
                          label: item.statusLabel,
                        ),
                      ],
                    ),
                    if (item.distanceLabel != null ||
                        item.severity != null ||
                        item.photoUrl != null) ...[
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          if (item.distanceLabel != null)
                            Chip(
                              visualDensity: VisualDensity.compact,
                              avatar: const Icon(Icons.near_me_outlined, size: 14),
                              label: Text(item.distanceLabel!),
                            ),
                          if (item.severity != null)
                            Chip(
                              visualDensity: VisualDensity.compact,
                              label: Text(item.severity!.toUpperCase()),
                            ),
                          if (item.photoUrl != null)
                            const Chip(
                              visualDensity: VisualDensity.compact,
                              avatar: Icon(Icons.photo_outlined, size: 14),
                              label: Text('Photo'),
                            ),
                        ],
                      ),
                    ],
                    if (item.locationText.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(
                        item.locationText,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                    const SizedBox(height: 6),
                    Text(
                      item.description,
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium,
                    ),
                    if (item.createdAt != null) ...[
                      const SizedBox(height: 6),
                      Text(
                        _formatDate(item.createdAt!),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        if (!isInProgress) ...[
                          OutlinedButton(
                            onPressed: busy
                                ? null
                                : () => _setStatus(item, 'in_progress'),
                            child: const Text('In progress'),
                          ),
                          const SizedBox(width: 8),
                        ],
                        FilledButton.tonal(
                          onPressed: busy
                              ? null
                              : () => _setStatus(item, 'resolved'),
                          child: Text(busy ? 'Saving…' : 'Mark resolved'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

class _StatusBadge extends StatelessWidget {
  const _StatusBadge({required this.status, required this.label});

  final String status;
  final String label;

  @override
  Widget build(BuildContext context) {
    final (Color bg, Color fg) = switch (status.toLowerCase()) {
      'open' => (Colors.orange.shade50, Colors.orange.shade900),
      'acknowledged' => (Colors.blue.shade50, Colors.blue.shade900),
      'in_progress' => (Colors.indigo.shade50, Colors.indigo.shade900),
      'resolved' => (Colors.green.shade50, Colors.green.shade900),
      _ => (Colors.grey.shade200, Colors.grey.shade800),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(color: fg, fontWeight: FontWeight.w700, fontSize: 12),
      ),
    );
  }
}
