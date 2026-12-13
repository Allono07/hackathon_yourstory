import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:image_picker/image_picker.dart';
import 'package:latlong2/latlong.dart';
import '../services/ai_voice_service.dart';
import '../widgets/create_report_sheet.dart';

class AiVoiceScreen extends StatefulWidget {
  const AiVoiceScreen({super.key});

  @override
  State<AiVoiceScreen> createState() => _AiVoiceScreenState();
}

class _AiVoiceScreenState extends State<AiVoiceScreen>
    with SingleTickerProviderStateMixin {
  late final AiVoiceService _voice;
  late final AnimationController _pulse;
  final MapController _mapController = MapController();
  AiVoiceState _state = AiVoiceState.connecting;
  String _detail = 'Preparing your private voice session…';
  AiVoiceConfirmation? _confirmation;
  AiVehicleMapSnapshot? _vehicleSnapshot;
  AiEtaSnapshot? _etaSnapshot;
  Uint8List? _selectedPhotoBytes;
  Map<String, dynamic>? _photoTriageResult;
  bool _triagingPhoto = false;
  bool _checkingEta = false;
  final List<_TranscriptLine> _transcript = [];
  bool _submitting = false;
  bool _endingByUser = false;

  @override
  void initState() {
    super.initState();
    _pulse = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1150),
      lowerBound: .92,
      upperBound: 1.08,
    )..repeat(reverse: true);
    _voice = AiVoiceService(
      onState: (state, detail) {
        if (mounted) {
          setState(() {
            _state = state;
            _detail = detail;
          });
        }
      },
      onTranscript: _updateTranscript,
      onConfirmation: (confirmation) {
        if (mounted) setState(() => _confirmation = confirmation);
      },
      onVehicleStatus: (snapshot) {
        if (!mounted) return;
        setState(() => _vehicleSnapshot = snapshot);
        if (snapshot.hasAnyPoint) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            _fitVehicleMap(snapshot);
          });
        }
      },
      onEta: (eta) {
        if (mounted) setState(() => _etaSnapshot = eta);
      },
      onPhotoCaptureRequested: (source, reason) {
        if (!mounted) return;
        unawaited(_handlePhotoCaptureRequest(source, reason));
      },
      onMessage: (message, {isError = false}) {
        if (!mounted || _endingByUser || isError == true) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(message),
            backgroundColor: const Color(0xFF195C20),
            behavior: SnackBarBehavior.floating,
          ),
        );
      },
    );
    unawaited(_voice.start());
  }

  void _updateTranscript(AiVoiceTranscript update) {
    if (!mounted || update.text.trim().isEmpty) return;
    setState(() {
      final existingIndex = _transcript.lastIndexWhere(
        (line) => line.speaker == update.speaker && !line.finalized,
      );
      if (existingIndex >= 0) {
        _transcript[existingIndex].text = update.text;
        if (update.finalChunk) _transcript[existingIndex].finalized = true;
      } else {
        _transcript.add(
          _TranscriptLine(
            update.speaker,
            update.text,
            finalized: update.finalChunk,
          ),
        );
      }
      while (_transcript.length > 18) {
        _transcript.removeAt(0);
      }
    });
  }

  Future<void> _confirm() async {
    if (_submitting || _confirmation == null) return;
    setState(() => _submitting = true);
    try {
      await _voice.confirmByTap();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _checkEta() async {
    if (_checkingEta) return;
    setState(() => _checkingEta = true);
    try {
      await _voice.fetchEta();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _checkingEta = false);
    }
  }

  Future<void> _pickAndTriagePhoto(ImageSource source) async {
    if (_triagingPhoto) return;
    try {
      final picker = ImagePicker();
      final picked = await picker.pickImage(
        source: source,
        maxWidth: 1280,
        imageQuality: 80,
      );
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      setState(() {
        _triagingPhoto = true;
        _selectedPhotoBytes = bytes;
        _photoTriageResult = null;
      });
      final result = await _voice.triagePhoto(bytes: bytes);
      if (!mounted) return;
      setState(() => _photoTriageResult = result);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _triagingPhoto = false);
    }
  }

  Future<void> _openTypedIssueSheet({String initialDescription = ''}) async {
    final created = await CreateReportSheet.show(
      context,
      initialDescription: initialDescription,
    );
    if (created != null && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Issue ticket created and saved to My reports.')),
      );
    }
  }

  Future<void> _handlePhotoCaptureRequest(String source, String reason) async {
    if (!mounted) return;
    if (source == 'camera') {
      await _pickAndTriagePhoto(ImageSource.camera);
      return;
    }
    if (source == 'gallery') {
      await _pickAndTriagePhoto(ImageSource.gallery);
      return;
    }
    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      useSafeArea: true,
      builder: (sheetCtx) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Report with photo or text',
              style: Theme.of(sheetCtx).textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
            if (reason.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                reason,
                style: Theme.of(sheetCtx).textTheme.bodySmall?.copyWith(
                  color: Theme.of(sheetCtx).colorScheme.onSurfaceVariant,
                ),
              ),
            ],
            const SizedBox(height: 14),
            FilledButton.icon(
              onPressed: () {
                Navigator.of(sheetCtx).pop();
                unawaited(_pickAndTriagePhoto(ImageSource.camera));
              },
              icon: const Icon(Icons.camera_alt_outlined),
              label: const Text('Take photo with camera'),
            ),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: () {
                Navigator.of(sheetCtx).pop();
                unawaited(_pickAndTriagePhoto(ImageSource.gallery));
              },
              icon: const Icon(Icons.photo_library_outlined),
              label: const Text('Choose photo from gallery'),
            ),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: () {
                Navigator.of(sheetCtx).pop();
                unawaited(_openTypedIssueSheet(initialDescription: reason));
              },
              icon: const Icon(Icons.edit_note_rounded),
              label: const Text('Type issue & create ticket'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _end() async {
    if (_endingByUser) return;
    _endingByUser = true;
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    await _voice.stop();
    if (!mounted) return;
    messenger.hideCurrentSnackBar();
    Navigator.of(context).pop();
    messenger.showSnackBar(
      const SnackBar(
        content: Text('AI assistant talking stopped.'),
        backgroundColor: Color(0xFF195C20),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  @override
  void dispose() {
    _pulse.dispose();
    _mapController.dispose();
    unawaited(_voice.dispose());
    super.dispose();
  }

  void _fitVehicleMap(AiVehicleMapSnapshot snapshot) {
    if (!mounted) return;
    final points = <LatLng>[
      if (snapshot.hasResidentPoint)
        LatLng(snapshot.residentLat!, snapshot.residentLng!),
      if (snapshot.hasRiderPoint)
        LatLng(snapshot.riderLat!, snapshot.riderLng!),
    ];
    if (points.isEmpty) return;
    try {
      if (points.length == 2 &&
          (points[0].latitude != points[1].latitude ||
              points[0].longitude != points[1].longitude)) {
        _mapController.fitCamera(
          CameraFit.bounds(
            bounds: LatLngBounds.fromPoints(points),
            padding: const EdgeInsets.all(42),
            maxZoom: 16.5,
          ),
        );
      } else {
        _mapController.move(points.first, 15.5);
      }
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final isActive =
        _state == AiVoiceState.listening || _state == AiVoiceState.speaking;
    final isError = _state == AiVoiceState.error;
    final isBusy =
        _state == AiVoiceState.connecting || _state == AiVoiceState.thinking;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_end());
      },
      child: Scaffold(
      appBar: AppBar(
        title: const Text(
          'Talk to TrashBuddy',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
        leading: IconButton(
          onPressed: _end,
          icon: const Icon(Icons.close),
          tooltip: 'Close voice assistant',
        ),
      ),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 18),
                children: [
                  Container(
                    padding: const EdgeInsets.fromLTRB(18, 20, 18, 18),
                    decoration: BoxDecoration(
                      color: scheme.primary,
                      borderRadius: BorderRadius.circular(28),
                      gradient: const LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: [Color(0xFF237C35), Color(0xFF145522)],
                      ),
                    ),
                    child: Column(
                      children: [
                        SizedBox(
                          height: 102,
                          child: Image.asset(
                            'assets/images/trash_buddy.png',
                            fit: BoxFit.contain,
                          ),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          _state == AiVoiceState.speaking
                              ? 'I’m here with you.'
                              : 'How can I help today?',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.headlineSmall
                              ?.copyWith(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                              ),
                        ),
                        const SizedBox(height: 7),
                        Text(
                          'Ask about your collection vehicle or report a missed pickup.',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(
                                color: Colors.white.withValues(alpha: .88),
                              ),
                        ),
                        const SizedBox(height: 18),
                        ScaleTransition(
                          scale: isActive
                              ? _pulse
                              : const AlwaysStoppedAnimation(1),
                          child: Container(
                            width: 76,
                            height: 76,
                            decoration: BoxDecoration(
                              color: Colors.white,
                              shape: BoxShape.circle,
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: .18),
                                  blurRadius: 18,
                                  offset: const Offset(0, 8),
                                ),
                              ],
                            ),
                            child: Icon(
                              _state == AiVoiceState.speaking
                                  ? Icons.graphic_eq_rounded
                                  : Icons.mic_rounded,
                              color: isError ? Colors.red : scheme.primary,
                              size: 34,
                            ),
                          ),
                        ),
                        const SizedBox(height: 12),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            if (isBusy) ...[
                              const SizedBox(
                                width: 14,
                                height: 14,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              ),
                              const SizedBox(width: 9),
                            ] else ...[
                              Container(
                                width: 8,
                                height: 8,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: isError
                                      ? const Color(0xFFFF8A80)
                                      : const Color(0xFFB6E5B9),
                                ),
                              ),
                              const SizedBox(width: 8),
                            ],
                            Flexible(
                              child: Text(
                                _detail,
                                textAlign: TextAlign.center,
                                style: Theme.of(context).textTheme.labelLarge
                                    ?.copyWith(
                                      color: Colors.white,
                                      fontWeight: FontWeight.w600,
                                    ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 15,
                      vertical: 13,
                    ),
                    decoration: BoxDecoration(
                      color: scheme.surfaceContainerHighest.withValues(
                        alpha: .72,
                      ),
                      borderRadius: BorderRadius.circular(18),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          Icons.translate_rounded,
                          color: scheme.primary,
                          size: 21,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            'Speak in Kannada, Hindi, English, or mix them naturally.',
                            style: Theme.of(
                              context,
                            ).textTheme.bodySmall?.copyWith(height: 1.35),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 10,
                    runSpacing: 8,
                    children: [
                      OutlinedButton.icon(
                        onPressed: _checkingEta ? null : _checkEta,
                        icon: const Icon(Icons.schedule_rounded, size: 18),
                        label: Text(
                          _checkingEta ? 'Checking ETA…' : 'Check arrival ETA',
                        ),
                      ),
                      OutlinedButton.icon(
                        onPressed: _triagingPhoto
                            ? null
                            : () => _pickAndTriagePhoto(ImageSource.camera),
                        icon: const Icon(Icons.camera_alt_outlined, size: 18),
                        label: Text(
                          _triagingPhoto ? 'Analyzing photo…' : 'Camera report',
                        ),
                      ),
                      OutlinedButton.icon(
                        onPressed: _triagingPhoto
                            ? null
                            : () => _pickAndTriagePhoto(ImageSource.gallery),
                        icon: const Icon(Icons.photo_library_outlined, size: 18),
                        label: const Text('Gallery'),
                      ),
                      OutlinedButton.icon(
                        onPressed: () => unawaited(_openTypedIssueSheet()),
                        icon: const Icon(Icons.edit_note_rounded, size: 18),
                        label: const Text('Type issue'),
                      ),
                    ],
                  ),
                  if (_selectedPhotoBytes != null ||
                      _photoTriageResult != null) ...[
                    const SizedBox(height: 14),
                    _photoTriageCard(scheme),
                  ],
                  if (_etaSnapshot != null) ...[
                    const SizedBox(height: 14),
                    _etaCard(scheme),
                  ],
                  if (_confirmation != null) ...[
                    const SizedBox(height: 14),
                    _confirmationCard(scheme),
                  ],
                  if (_vehicleSnapshot != null &&
                      _vehicleSnapshot!.hasAnyPoint) ...[
                    const SizedBox(height: 14),
                    _vehicleMapCard(scheme),
                  ],
                  if (_transcript.isNotEmpty) ...[
                    const SizedBox(height: 20),
                    Text(
                      'Conversation',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 9),
                    for (final line in _transcript)
                      _transcriptBubble(line, scheme),
                  ],
                  if (isError || _state == AiVoiceState.stopped) ...[
                    const SizedBox(height: 14),
                    SizedBox(
                      height: 54,
                      child: FilledButton.icon(
                        onPressed: () {
                          setState(() {
                            _state = AiVoiceState.connecting;
                            _detail = 'Starting a fresh voice session…';
                          });
                          unawaited(_voice.start());
                        },
                        icon: const Icon(Icons.refresh),
                        label: Text(
                          isError ? 'Try again' : 'Start again',
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 6, 18, 16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Icon(
                        Icons.lock_outline_rounded,
                        size: 15,
                        color: scheme.onSurfaceVariant,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Voice streams to Gemini for this conversation. Reports are sent only after spoken confirmation.',
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: scheme.onSurfaceVariant,
                                height: 1.25,
                              ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 56,
                    child: FilledButton.tonalIcon(
                      onPressed: _end,
                      style: FilledButton.styleFrom(
                        backgroundColor: scheme.errorContainer,
                        foregroundColor: scheme.onErrorContainer,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(18),
                        ),
                      ),
                      icon: const Icon(Icons.stop_rounded, size: 24),
                      label: const Text(
                        'End voice session',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    ),
    );
  }

  Widget _etaCard(ColorScheme scheme) {
    final eta = _etaSnapshot!;
    final title = !eta.assigned
        ? 'No assigned vehicle yet'
        : (eta.fresh && eta.estimatedMinutes != null)
        ? 'Arriving in ~${eta.estimatedMinutes} min'
        : 'Waiting for active movement';
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.schedule_rounded, color: scheme.primary, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  title,
                  style: Theme.of(
                    context,
                  ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                ),
              ),
              if (eta.historicalWindowLabel != null)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    color: scheme.primaryContainer.withValues(alpha: .6),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    'Usual ${eta.historicalWindowLabel}',
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: scheme.primary,
                    ),
                  ),
                ),
            ],
          ),
          if (eta.summary.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              eta.summary,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
            ),
          ],
        ],
      ),
    );
  }

  Widget _photoTriageCard(ColorScheme scheme) {
    final triage = _photoTriageResult?['triage'] is Map
        ? _photoTriageResult!['triage'] as Map
        : null;
    final duplicates = _photoTriageResult?['duplicates'] is List
        ? _photoTriageResult!['duplicates'] as List
        : const [];
    final severity = triage?['severity']?.toString().toUpperCase();
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.photo_camera_outlined, color: scheme.primary, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  _triagingPhoto
                      ? 'Analyzing photo & uploading…'
                      : 'Photo issue triage',
                  style: Theme.of(
                    context,
                  ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                ),
              ),
              if (severity != null)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.amber.withValues(alpha: .22),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    severity,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
            ],
          ),
          if (_selectedPhotoBytes != null) ...[
            const SizedBox(height: 10),
            ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: Image.memory(
                _selectedPhotoBytes!,
                height: 150,
                width: double.infinity,
                fit: BoxFit.cover,
              ),
            ),
          ],
          if (duplicates.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: Colors.amber.withValues(alpha: .16),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.amber.shade700),
              ),
              child: Text(
                'Duplicate alert: An open report already exists ${(duplicates.first as Map)['distanceMeters'] ?? '?'} m away. Submitting will link this photo to it.',
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w600),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _vehicleMapCard(ColorScheme scheme) {
    final snapshot = _vehicleSnapshot!;
    final residentPoint = snapshot.hasResidentPoint
        ? LatLng(snapshot.residentLat!, snapshot.residentLng!)
        : null;
    final riderPoint = snapshot.hasRiderPoint
        ? LatLng(snapshot.riderLat!, snapshot.riderLng!)
        : null;
    final initialCenter =
        riderPoint ?? residentPoint ?? const LatLng(12.9716, 77.5946);
    final distance = snapshot.distanceMeters;
    final distanceLabel = distance == null
        ? null
        : distance < 1000
        ? '$distance m away'
        : '${(distance / 1000).toStringAsFixed(1)} km away';
    final riderTitle = !snapshot.assigned
        ? 'No rider assigned yet'
        : [
            snapshot.riderName.isNotEmpty
                ? snapshot.riderName
                : 'Assigned rider',
            if (snapshot.vehicleNumber.isNotEmpty) snapshot.vehicleNumber,
          ].join(' · ');

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.location_on_outlined, color: scheme.primary, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  riderTitle,
                  style: Theme.of(
                    context,
                  ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                ),
              ),
              if (snapshot.assigned)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    color: (snapshot.fresh ? Colors.green : Colors.orange)
                        .withValues(alpha: .14),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    snapshot.hasRiderPoint
                        ? (snapshot.fresh ? 'Live' : 'Last known')
                        : 'No GPS yet',
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: snapshot.fresh
                          ? Colors.green.shade800
                          : Colors.orange.shade800,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
            ],
          ),
          if (distanceLabel != null || snapshot.residentLabel.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              [
                if (distanceLabel != null) distanceLabel,
                if (snapshot.residentLabel.isNotEmpty)
                  'Your point: ${snapshot.residentLabel}',
              ].join(' · '),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          ],
          const SizedBox(height: 10),
          SizedBox(
            height: 210,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: Stack(
                children: [
                  FlutterMap(
                    mapController: _mapController,
                    options: MapOptions(
                      initialCenter: initialCenter,
                      initialZoom: 15,
                    ),
                    children: [
                      TileLayer(
                        urlTemplate: const String.fromEnvironment(
                          'MAP_TILE_URL',
                          defaultValue:
                              'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                        ),
                        userAgentPackageName: 'com.example.resident_app',
                      ),
                      MarkerLayer(
                        markers: [
                          if (residentPoint != null)
                            Marker(
                              point: residentPoint,
                              width: 40,
                              height: 40,
                              child: const Tooltip(
                                message: 'Your home',
                                child: Icon(
                                  Icons.home_rounded,
                                  color: Color(0xFF218838),
                                  size: 34,
                                ),
                              ),
                            ),
                          if (riderPoint != null)
                            Marker(
                              point: riderPoint,
                              width: 44,
                              height: 44,
                              child: Tooltip(
                                message: riderTitle,
                                child: Container(
                                  decoration: BoxDecoration(
                                    color: Colors.white,
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: scheme.primary,
                                      width: 2,
                                    ),
                                    boxShadow: const [
                                      BoxShadow(
                                        color: Color(0x33000000),
                                        blurRadius: 6,
                                        offset: Offset(0, 2),
                                      ),
                                    ],
                                  ),
                                  child: Padding(
                                    padding: const EdgeInsets.all(3),
                                    child: Image.asset(
                                      'assets/images/auto.webp',
                                      fit: BoxFit.contain,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                      const Align(
                        alignment: Alignment.bottomLeft,
                        child: ColoredBox(
                          color: Colors.white,
                          child: Padding(
                            padding: EdgeInsets.all(3),
                            child: Text(
                              '© OpenStreetMap contributors',
                              style: TextStyle(
                                fontSize: 10,
                                color: Colors.black87,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _confirmationCard(ColorScheme scheme) {
    final confirmation = _confirmation!;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final cardBg = isDark ? const Color(0xFF1A251D) : const Color(0xFFF3F8F4);
    final summaryBg = isDark ? const Color(0xFF111913) : Colors.white;
    final titleColor = isDark ? Colors.white : const Color(0xFF122316);
    final bodyColor = isDark
        ? const Color(0xFFD5E5D8)
        : const Color(0xFF2A3B2E);
    final mutedColor = isDark
        ? const Color(0xFFA7BFB0)
        : const Color(0xFF4F6455);
    final waitingForSpeech = !_voice.canConfirmBySpeech;

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: cardBg,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: scheme.primary, width: 1.5),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.fact_check_outlined, color: scheme.primary, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  'Confirm before sending',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    color: titleColor,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            'TrashBuddy will read the report summary. Say “yes” to submit, or “no” to cancel. The report will not be sent until you confirm aloud.',
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: bodyColor,
              height: 1.4,
            ),
          ),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: summaryBg,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(
                color: scheme.primary.withValues(alpha: .28),
              ),
            ),
            child: Text(
              confirmation.summary,
              style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                color: titleColor,
                fontWeight: FontWeight.w700,
                height: 1.35,
              ),
            ),
          ),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            height: 52,
            child: FilledButton.icon(
              onPressed: _submitting || waitingForSpeech ? null : _confirm,
              icon: _submitting
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Icon(Icons.check_rounded),
              label: Text(
                _submitting ? 'Submitting…' : 'Confirm report',
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                ),
              ),
              style: FilledButton.styleFrom(
                backgroundColor: scheme.primary,
                foregroundColor: Colors.white,
                disabledBackgroundColor: isDark
                    ? const Color(0xFF2B3A2F)
                    : const Color(0xFFD8E4DB),
                disabledForegroundColor: mutedColor,
              ),
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Icon(
                waitingForSpeech
                    ? Icons.mic_none_rounded
                    : Icons.check_circle_outline,
                size: 16,
                color: waitingForSpeech ? mutedColor : scheme.primary,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  waitingForSpeech
                      ? 'Waiting for you to say “yes, submit it”.'
                      : 'Your spoken confirmation was heard.',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: waitingForSpeech ? mutedColor : scheme.primary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _transcriptBubble(_TranscriptLine line, ColorScheme scheme) {
    final isAssistant = line.speaker == 'TrashBuddy';
    return Align(
      alignment: isAssistant ? Alignment.centerLeft : Alignment.centerRight,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 330),
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: isAssistant
              ? scheme.surfaceContainerHighest
              : scheme.primary.withValues(alpha: .10),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              line.speaker,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: scheme.primary,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              line.text,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(height: 1.35),
            ),
          ],
        ),
      ),
    );
  }
}

class _TranscriptLine {
  _TranscriptLine(this.speaker, this.text, {this.finalized = false});
  final String speaker;
  String text;
  bool finalized;
}
