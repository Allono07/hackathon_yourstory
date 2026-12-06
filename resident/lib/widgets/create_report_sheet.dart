import 'package:flutter/material.dart';

import '../services/api_service.dart';

class CreateReportSheet extends StatefulWidget {
  const CreateReportSheet({
    super.key,
    this.initialCategory = 'OTHER',
    this.initialDescription = '',
    this.onSubmitRequest,
  });

  final String initialCategory;
  final String initialDescription;
  final Future<Map<String, dynamic>> Function(Map<String, dynamic> payload)?
  onSubmitRequest;

  static Future<Map<String, dynamic>?> show(
    BuildContext context, {
    String initialCategory = 'OTHER',
    String initialDescription = '',
    Future<Map<String, dynamic>> Function(Map<String, dynamic> payload)?
    onSubmitRequest,
  }) {
    return showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => CreateReportSheet(
        initialCategory: initialCategory,
        initialDescription: initialDescription,
        onSubmitRequest: onSubmitRequest,
      ),
    );
  }

  @override
  State<CreateReportSheet> createState() => _CreateReportSheetState();
}

class _CreateReportSheetState extends State<CreateReportSheet> {
  static const List<(String value, String label)> _categories = [
    ('MISSED_COLLECTION', 'Missed collection'),
    ('OVERFLOWING_BIN', 'Overflowing bin / waste pile'),
    ('ROUTE_ISSUE', 'Pothole / roadblock / route issue'),
    ('COLLECTION_ACCESS_ISSUE', 'Collection access issue'),
    ('OTHER', 'Other civic / street issue'),
  ];

  late String _category;
  late final TextEditingController _descriptionController;
  final TextEditingController _streetController = TextEditingController();
  bool _submitting = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _category = _categories.any((c) => c.$1 == widget.initialCategory)
        ? widget.initialCategory
        : 'OTHER';
    _descriptionController = TextEditingController(
      text: widget.initialDescription,
    );
  }

  @override
  void dispose() {
    _descriptionController.dispose();
    _streetController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final description = _descriptionController.text.trim();
    if (description.length < 3) {
      setState(() => _error = 'Please describe the issue (at least 3 characters).');
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });

    final payload = <String, dynamic>{
      'category': _category,
      'description': description,
      if (_streetController.text.trim().isNotEmpty)
        'streetName': _streetController.text.trim(),
    };

    try {
      final res = widget.onSubmitRequest != null
          ? await widget.onSubmitRequest!(payload)
          : await ApiService.request('POST', '/api/ai/resident/requests', payload);
      if (!mounted) return;
      Navigator.of(context).pop(res);
    } catch (error) {
      if (mounted) {
        setState(() {
          _submitting = false;
          _error = error.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 4, 20, 20 + bottomInset),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Create issue ticket',
              style: Theme.of(
                context,
              ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            Text(
              'Report a missed pickup, overflowing bin, broken pothole, roadblock, or any civic street issue.',
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              initialValue: _category,
              decoration: const InputDecoration(
                labelText: 'Issue category',
                border: OutlineInputBorder(),
              ),
              items: _categories
                  .map(
                    (entry) => DropdownMenuItem(
                      value: entry.$1,
                      child: Text(entry.$2),
                    ),
                  )
                  .toList(),
              onChanged: _submitting
                  ? null
                  : (value) {
                      if (value != null) setState(() => _category = value);
                    },
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _descriptionController,
              enabled: !_submitting,
              minLines: 3,
              maxLines: 5,
              maxLength: 2000,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(
                labelText: 'Describe the issue',
                hintText: 'e.g. Broken pothole outside Gate 2 blocking the collection auto',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _streetController,
              enabled: !_submitting,
              maxLength: 160,
              decoration: const InputDecoration(
                labelText: 'Street / landmark (optional)',
                hintText: 'Uses your saved street if left blank',
                border: OutlineInputBorder(),
                counterText: '',
              ),
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(
                _error!,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: scheme.error,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
            const SizedBox(height: 16),
            SizedBox(
              height: 50,
              child: FilledButton.icon(
                onPressed: _submitting ? null : _submit,
                icon: _submitting
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.send_rounded),
                label: Text(_submitting ? 'Creating ticket…' : 'Create ticket'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
