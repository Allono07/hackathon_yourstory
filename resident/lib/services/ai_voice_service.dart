import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';

import 'api_service.dart';

enum AiVoiceState { connecting, listening, thinking, speaking, error, stopped }

class AiVoiceTranscript {
  const AiVoiceTranscript(this.speaker, this.text, {this.finalChunk = false});
  final String speaker;
  final String text;
  final bool finalChunk;
}

class AiVoiceConfirmation {
  const AiVoiceConfirmation({
    required this.id,
    required this.summary,
    required this.expiresAt,
  });
  final String id;
  final String summary;
  final DateTime? expiresAt;
}

class AiVehicleMapSnapshot {
  const AiVehicleMapSnapshot({
    required this.assigned,
    this.residentLat,
    this.residentLng,
    this.residentLabel = '',
    this.riderLat,
    this.riderLng,
    this.riderName = '',
    this.vehicleNumber = '',
    this.distanceMeters,
    this.fresh = false,
    this.lastUpdatedAt,
  });

  final bool assigned;
  final double? residentLat;
  final double? residentLng;
  final String residentLabel;
  final double? riderLat;
  final double? riderLng;
  final String riderName;
  final String vehicleNumber;
  final int? distanceMeters;
  final bool fresh;
  final DateTime? lastUpdatedAt;

  bool get hasResidentPoint => residentLat != null && residentLng != null;
  bool get hasRiderPoint => riderLat != null && riderLng != null;
  bool get hasAnyPoint => hasResidentPoint || hasRiderPoint;

  factory AiVehicleMapSnapshot.fromToolResponse(Map<String, dynamic> map) {
    final resident = map['resident'] is Map
        ? map['resident'] as Map
        : const <dynamic, dynamic>{};
    final vehicle = map['vehicle'] is Map
        ? map['vehicle'] as Map
        : const <dynamic, dynamic>{};
    final location = map['location'] is Map
        ? map['location'] as Map
        : const <dynamic, dynamic>{};

    final street = resident['street']?.toString().trim() ?? '';
    final locality = resident['locality']?.toString().trim() ?? '';
    final label = [street, locality].where((s) => s.isNotEmpty).join(', ');

    final rawDistance = map['distanceMeters'];
    return AiVehicleMapSnapshot(
      assigned: map['assigned'] == true,
      residentLat: (resident['latitude'] as num?)?.toDouble(),
      residentLng: (resident['longitude'] as num?)?.toDouble(),
      residentLabel: label,
      riderLat: (location['latitude'] as num?)?.toDouble(),
      riderLng: (location['longitude'] as num?)?.toDouble(),
      riderName: vehicle['riderName']?.toString().trim() ?? '',
      vehicleNumber: vehicle['vehicleNumber']?.toString().trim() ?? '',
      distanceMeters: rawDistance is num ? rawDistance.round() : null,
      fresh: map['fresh'] == true,
      lastUpdatedAt: DateTime.tryParse(map['lastUpdatedAt']?.toString() ?? ''),
    );
  }
}

class AiEtaSnapshot {
  const AiEtaSnapshot({
    required this.assigned,
    required this.fresh,
    required this.summary,
    this.estimatedMinutes,
    this.speedKmh,
    this.historicalWindowLabel,
    this.historicalSampleCount = 0,
  });

  final bool assigned;
  final bool fresh;
  final String summary;
  final int? estimatedMinutes;
  final int? speedKmh;
  final String? historicalWindowLabel;
  final int historicalSampleCount;

  factory AiEtaSnapshot.fromJson(Map<String, dynamic> map) {
    final hist = map['historicalWindow'] is Map
        ? map['historicalWindow'] as Map
        : const <dynamic, dynamic>{};
    return AiEtaSnapshot(
      assigned: map['assigned'] == true,
      fresh: map['fresh'] == true,
      summary: map['summary']?.toString().trim() ?? '',
      estimatedMinutes: (map['estimatedMinutes'] as num?)?.round(),
      speedKmh: (map['speedKmh'] as num?)?.round(),
      historicalWindowLabel: hist['label']?.toString().trim(),
      historicalSampleCount: (hist['sampleCount'] as num?)?.toInt() ?? 0,
    );
  }
}

class AiVoiceService {
  AiVoiceService({
    required this.onState,
    required this.onTranscript,
    required this.onConfirmation,
    required this.onMessage,
    this.onVehicleStatus,
    this.onEta,
    this.onPhotoCaptureRequested,
  });

  static const MethodChannel _audioMethodChannel = MethodChannel(
    'com.example.resident_app/voice_audio',
  );
  static const EventChannel _micEventChannel = EventChannel(
    'com.example.resident_app/voice_audio_mic',
  );

  final void Function(AiVoiceState state, String detail) onState;
  final void Function(AiVoiceTranscript transcript) onTranscript;
  final void Function(AiVoiceConfirmation? confirmation) onConfirmation;
  final void Function(String message, {bool? isError}) onMessage;
  final void Function(AiVehicleMapSnapshot snapshot)? onVehicleStatus;
  final void Function(AiEtaSnapshot eta)? onEta;
  final void Function(String source, String reason)? onPhotoCaptureRequested;

  StreamSubscription<dynamic>? _microphoneSubscription;
  WebSocket? _socket;
  Future<void>? _stoppingFuture;
  void Function(Map<String, dynamic> message)? _sendOverride;
  Future<Map<String, dynamic>> Function(
    String method,
    String path, [
    Map<String, dynamic>? body,
  ])?
  _apiOverride;
  AiVoiceConfirmation? _pendingConfirmation;
  String _userUtterance = '';
  String _assistantUtterance = '';
  String _lastFinalUtterance = '';
  bool _disposed = false;
  bool _audioReady = false;
  bool _closing = false;
  bool _failed = false;
  bool _setupComplete = false;
  bool _confirmationInFlight = false;
  bool _assistantSpeaking = false;
  bool _assistantTurnComplete = false;
  bool _toolCallInProgress = false;
  int _sessionGeneration = 0;
  DateTime? _playbackEndsAt;
  Timer? _setupTimer;
  Timer? _transcriptionTimer;
  Timer? _listeningStateTimer;

  AiVoiceConfirmation? get pendingConfirmation => _pendingConfirmation;
  bool get canConfirmBySpeech => _isAffirmative(_lastFinalUtterance);

  @visibleForTesting
  bool get isAssistantSpeaking => _assistantSpeaking;

  @visibleForTesting
  void configureTestTransport({
    required void Function(Map<String, dynamic> message) onSend,
    Future<Map<String, dynamic>> Function(
      String method,
      String path, [
      Map<String, dynamic>? body,
    ])?
    onApiRequest,
  }) {
    _sendOverride = onSend;
    _apiOverride = onApiRequest;
  }

  @visibleForTesting
  void handleServerMessageForTest(Map<String, dynamic> message) {
    _handleMessage(message);
  }

  @visibleForTesting
  void handleMicrophoneChunkForTest(Uint8List chunk) {
    _forwardMicrophoneChunk(chunk);
  }

  void _resetSessionState() {
    _userUtterance = '';
    _assistantUtterance = '';
    _lastFinalUtterance = '';
    _pendingConfirmation = null;
    _confirmationInFlight = false;
    _assistantSpeaking = false;
    _assistantTurnComplete = false;
    _toolCallInProgress = false;
    _playbackEndsAt = null;
  }

  Future<void> start() async {
    final generation = ++_sessionGeneration;
    try {
      await _stoppingFuture;
      if (generation != _sessionGeneration || _disposed || _closing) return;
      _failed = false;
      _setupComplete = false;
      _resetSessionState();
      onState(AiVoiceState.connecting, 'Preparing your private voice session…');
      final permission = await Permission.microphone.request();
      if (generation != _sessionGeneration || _disposed || _closing) return;
      if (!permission.isGranted) {
        throw ApiException(
          permission.isPermanentlyDenied
              ? 'Microphone access is blocked. Allow it in your phone settings to talk to TrashBuddy.'
              : 'Microphone access is needed to talk to TrashBuddy.',
        );
      }

      final session = await ApiService.request(
        'POST',
        '/api/ai/session/resident',
      );
      if (generation != _sessionGeneration || _disposed || _closing) return;
      final token = session['token']?.toString();
      final setup = session['setup'];
      if (token == null || setup is! Map) {
        throw ApiException('The backend returned an incomplete voice session.');
      }

      final uri = Uri(
        scheme: 'wss',
        host: 'generativelanguage.googleapis.com',
        path:
            '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained',
        queryParameters: {'access_token': token},
      );
      final socket = await WebSocket.connect(uri.toString()).timeout(
        const Duration(seconds: 20),
        onTimeout: () =>
            throw TimeoutException('Gemini Live took too long to connect.'),
      );
      if (generation != _sessionGeneration || _disposed || _closing) {
        unawaited(
          socket
              .close(
                WebSocketStatus.normalClosure,
                'Resident ended voice session',
              )
              .timeout(const Duration(seconds: 2))
              .catchError((_) {}),
        );
        return;
      }
      _socket = socket;
      socket.pingInterval = const Duration(seconds: 20);
      socket.listen(
        _handleFrame,
        onError: (Object error) {
          if (generation != _sessionGeneration || _closing || _disposed) return;
          debugPrint('[AiVoiceService] WebSocket error: $error');
          _fail('Voice connection error: $error');
        },
        onDone: () {
          if (generation == _sessionGeneration &&
              !_closing &&
              !_disposed &&
              !_failed) {
            final code = socket.closeCode;
            final reason = socket.closeReason?.trim() ?? '';
            debugPrint(
              '[AiVoiceService] WebSocket closed: code=$code reason=$reason',
            );
            if (code == WebSocketStatus.normalClosure ||
                code == WebSocketStatus.goingAway) {
              onState(
                AiVoiceState.stopped,
                'Voice session ended. You can start again.',
              );
              unawaited(stop());
            } else {
              final codeLabel = code == null ? 'connection lost' : 'code $code';
              final detail = reason.isNotEmpty
                  ? 'Voice session closed ($codeLabel): $reason'
                  : 'Voice connection closed unexpectedly ($codeLabel). Please try again.';
              _fail(detail);
            }
          }
        },
        cancelOnError: false,
      );
      _send({'setup': setup});
      _setupTimer = Timer(const Duration(seconds: 20), () {
        if (generation == _sessionGeneration &&
            !_disposed &&
            !_closing &&
            !_setupComplete) {
          _fail(
            'Gemini connected but did not finish voice setup. Check the model and Gemini API configuration.',
          );
        }
      });
    } catch (error) {
      if (generation != _sessionGeneration || _disposed || _closing) return;
      _fail(
        error is TimeoutException
            ? error.message ?? 'Connection timed out.'
            : error.toString(),
      );
    }
  }

  void _handleFrame(dynamic frame) {
    try {
      final text = frame is String
          ? frame
          : utf8.decode(frame as List<int>, allowMalformed: true);
      final message = jsonDecode(text) as Map<String, dynamic>;
      _handleMessage(message);
    } catch (error) {
      _fail('Could not read a voice response: $error');
    }
  }

  void _handleMessage(Map<String, dynamic> message) {
    if (message['error'] is Map) {
      final error = message['error'] as Map;
      _fail(
        error['message']?.toString() ?? 'Gemini rejected the voice session.',
      );
      return;
    }
    if (message['setupComplete'] != null) {
      _setupComplete = true;
      _setupTimer?.cancel();
      _setupTimer = null;
      if (_sendOverride == null) {
        unawaited(_beginDuplexAudio());
      } else {
        onState(AiVoiceState.listening, 'Listening · speak naturally');
      }
    }

    final content = message['serverContent'];
    if (content is Map) {
      final input = content['inputTranscription'];
      if (input is Map && input['text'] != null) {
        final incomingText = input['text'].toString();
        // If user starts speaking while only the tail of a completed assistant
        // turn is still draining on the speaker, flush playback immediately.
        if (_assistantSpeaking &&
            _assistantTurnComplete &&
            incomingText.trim().isNotEmpty &&
            incomingText.trim() != _lastFinalUtterance) {
          _stopPlaybackImmediate();
        }
        _userUtterance = _mergeTranscript(_userUtterance, incomingText);
        final finished = input['finished'] == true;
        onTranscript(
          AiVoiceTranscript('You', _userUtterance, finalChunk: finished),
        );
        if (finished) {
          _transcriptionTimer?.cancel();
          _transcriptionTimer = null;
          _lastFinalUtterance = _userUtterance.trim();
          _userUtterance = '';
        } else {
          _transcriptionTimer?.cancel();
          _transcriptionTimer = Timer(const Duration(milliseconds: 500), () {
            final settledUtterance = _userUtterance.trim();
            _lastFinalUtterance = settledUtterance;
            _userUtterance = '';
            if (settledUtterance.isNotEmpty) {
              onTranscript(
                AiVoiceTranscript('You', settledUtterance, finalChunk: true),
              );
            }
          });
        }
      }
      final output = content['outputTranscription'];
      if (output is Map && output['text'] != null) {
        _beginAssistantSpeaking();
        _assistantUtterance = _mergeTranscript(
          _assistantUtterance,
          output['text'].toString(),
        );
        onTranscript(AiVoiceTranscript('TrashBuddy', _assistantUtterance));
      }
      final turn = content['modelTurn'];
      if (turn is Map && turn['parts'] is List) {
        for (final part in turn['parts'] as List) {
          if (part is Map && part['inlineData'] is Map) {
            _beginAssistantSpeaking();
            final inline = part['inlineData'] as Map;
            final data = inline['data']?.toString();
            if (data != null) {
              _playAudio(data);
            }
          }
        }
      }
      final wasInterrupted = content['interrupted'] == true;
      if (wasInterrupted) {
        if (_assistantUtterance.isNotEmpty) {
          onTranscript(
            AiVoiceTranscript(
              'TrashBuddy',
              _assistantUtterance,
              finalChunk: true,
            ),
          );
        }
        _assistantUtterance = '';
        _stopPlaybackImmediate();
      }
      if (!wasInterrupted && content['turnComplete'] == true) {
        if (_assistantUtterance.isNotEmpty) {
          onTranscript(
            AiVoiceTranscript(
              'TrashBuddy',
              _assistantUtterance,
              finalChunk: true,
            ),
          );
        }
        _assistantUtterance = '';
        _assistantTurnComplete = true;
        _scheduleListeningState();
      }
    }

    final calls = message['toolCall'];
    if (calls is Map && calls['functionCalls'] is List) {
      _toolCallInProgress = true;
      unawaited(_runToolCalls(calls['functionCalls'] as List));
    }
    if (message['toolCallCancellation'] != null) {
      _toolCallInProgress = false;
      if (!_assistantSpeaking && !_disposed && !_closing) {
        onState(AiVoiceState.listening, 'Listening · speak naturally');
      }
    }
    if (message['goAway'] != null) {
      debugPrint('[AiVoiceService] Received goAway: ${message['goAway']}');
      onState(
        AiVoiceState.stopped,
        'This voice session is ending. Start again to continue.',
      );
      unawaited(stop());
    }
  }

  void _finalizePendingUserUtterance() {
    if (_userUtterance.trim().isEmpty) return;
    _transcriptionTimer?.cancel();
    _transcriptionTimer = null;
    final settledUtterance = _userUtterance.trim();
    _lastFinalUtterance = settledUtterance;
    _userUtterance = '';
    onTranscript(AiVoiceTranscript('You', settledUtterance, finalChunk: true));
  }

  void _beginAssistantSpeaking() {
    _finalizePendingUserUtterance();
    _listeningStateTimer?.cancel();
    _listeningStateTimer = null;
    _assistantTurnComplete = false;
    final wasSpeaking = _assistantSpeaking;
    _assistantSpeaking = true;
    if (!wasSpeaking) {
      onState(
        AiVoiceState.speaking,
        'TrashBuddy is speaking · speak anytime to interrupt',
      );
    }
  }

  bool get _isTransportOpen =>
      _sendOverride != null || _socket?.readyState == WebSocket.open;

  bool get _canSendAudio => _isTransportOpen && !_disposed && !_closing;

  void _forwardMicrophoneChunk(Uint8List chunk) {
    if (!_canSendAudio || chunk.isEmpty) {
      return;
    }
    _send({
      'realtimeInput': {
        'audio': {
          'data': base64Encode(chunk),
          'mimeType': 'audio/pcm;rate=16000',
        },
      },
    });
  }

  Future<void> _beginDuplexAudio() async {
    if (_disposed || _closing) return;
    try {
      await _microphoneSubscription?.cancel();
      _microphoneSubscription = _micEventChannel
          .receiveBroadcastStream()
          .listen(
            (event) {
              if (event is Uint8List) {
                _forwardMicrophoneChunk(event);
              }
            },
            onError: (Object error) {
              if (_disposed || _closing || _failed) return;
              _fail('Could not read from the microphone: $error');
            },
          );
      await _audioMethodChannel.invokeMethod('start');
      if (_disposed || _closing) return;
      _audioReady = true;
      onState(AiVoiceState.listening, 'Listening · speak naturally');
    } catch (error) {
      if (_disposed || _closing || _failed) return;
      _fail('Could not start full-duplex voice audio: $error');
    }
  }

  void _playAudio(String data) {
    try {
      final bytes = base64Decode(data);
      final chunkDuration = Duration(
        microseconds: (bytes.length * 1000000 / (24000 * 2)).round(),
      );
      final now = DateTime.now();
      final base = (_playbackEndsAt != null && _playbackEndsAt!.isAfter(now))
          ? _playbackEndsAt!
          : now;
      _playbackEndsAt = base.add(chunkDuration);

      if (_audioReady && !_disposed && !_closing) {
        unawaited(
          _audioMethodChannel
              .invokeMethod('playPcm', {'bytes': bytes})
              .catchError((Object error) {
                debugPrint('[AiVoiceService] playPcm failed: $error');
              }),
        );
      }
    } catch (error) {
      onMessage('Could not play a voice response: $error', isError: true);
    }
  }

  void _stopPlaybackImmediate() {
    _listeningStateTimer?.cancel();
    _listeningStateTimer = null;
    _playbackEndsAt = null;
    _assistantTurnComplete = false;
    _assistantSpeaking = false;
    if (_audioReady && !_disposed && !_closing) {
      unawaited(
        _audioMethodChannel.invokeMethod('flushPlayback').catchError((
          Object error,
        ) {
          debugPrint('[AiVoiceService] flushPlayback failed: $error');
        }),
      );
    }
    onState(AiVoiceState.listening, 'Listening · speak naturally');
  }

  void _scheduleListeningState() {
    if (_toolCallInProgress) return;
    _listeningStateTimer?.cancel();
    final audioEndAt = _playbackEndsAt;
    final remaining = audioEndAt == null
        ? const Duration(milliseconds: 180)
        : audioEndAt.difference(DateTime.now()) +
              const Duration(milliseconds: 180);
    _listeningStateTimer = Timer(
      remaining.isNegative ? const Duration(milliseconds: 40) : remaining,
      () {
        _listeningStateTimer = null;
        if (!_assistantTurnComplete ||
            _disposed ||
            _closing ||
            _toolCallInProgress) {
          return;
        }
        _playbackEndsAt = null;
        _assistantTurnComplete = false;
        _assistantSpeaking = false;
        onState(AiVoiceState.listening, 'Listening · speak naturally');
      },
    );
  }

  String _mergeTranscript(String current, String incoming) {
    final previous = current.trimRight();
    final next = incoming.trimLeft();
    if (next.isEmpty || next == previous || previous.endsWith(next)) {
      return previous;
    }
    if (previous.isEmpty || next.startsWith(previous)) return next;
    final maxOverlap = previous.length < next.length
        ? previous.length
        : next.length;
    for (var overlap = maxOverlap; overlap > 0; overlap--) {
      if (previous.substring(previous.length - overlap) ==
          next.substring(0, overlap)) {
        return previous + next.substring(overlap);
      }
    }
    return '$previous $next'.trim();
  }

  Future<void> _runToolCalls(List calls) async {
    final responses = <Map<String, dynamic>>[];
    onState(AiVoiceState.thinking, 'Checking your collection details…');
    for (final raw in calls) {
      if (raw is! Map) continue;
      final id = raw['id']?.toString() ?? '';
      final name = raw['name']?.toString() ?? '';
      final args = raw['args'] is Map
          ? Map<String, dynamic>.from(raw['args'] as Map)
          : <String, dynamic>{};
      dynamic response;
      try {
        if (name == 'confirmPreparedAction') {
          response = await _confirm(args['confirmationId']?.toString());
        } else if (name == 'cancelPreparedAction') {
          response = await _cancel(args['confirmationId']?.toString());
        } else if (name == 'requestPhotoCapture') {
          final source = args['source']?.toString().trim().toLowerCase() ?? 'any';
          final reason = args['reason']?.toString().trim() ?? '';
          onPhotoCaptureRequested?.call(source, reason);
          response = {'opened': true, 'source': source};
        } else if (name == 'getVehicleStatus' ||
            name == 'getPredictedArrival' ||
            name == 'prepareMissedCollectionReport' ||
            name == 'prepareServiceRequestReport') {
          final apiOverride = _apiOverride;
          final result = apiOverride != null
              ? await apiOverride(
                  'POST',
                  '/api/ai/resident/tools/$name',
                  {'arguments': args},
                )
              : await ApiService.request(
                  'POST',
                  '/api/ai/resident/tools/$name',
                  {'arguments': args},
                );
          response = result['data'] ?? result;
          if (name == 'getVehicleStatus' && response is Map) {
            onVehicleStatus?.call(
              AiVehicleMapSnapshot.fromToolResponse(
                Map<String, dynamic>.from(response),
              ),
            );
          } else if (name == 'getPredictedArrival' && response is Map) {
            onEta?.call(
              AiEtaSnapshot.fromJson(Map<String, dynamic>.from(response)),
            );
          }
          _capturePreparedAction(response);
        } else {
          response = {
            'error': 'That action is not available in the resident app.',
          };
        }
      } catch (error) {
        response = {'error': error.toString()};
      }
      responses.add({'id': id, 'name': name, 'response': response ?? {}});
    }
    if (_isTransportOpen && !_disposed && !_closing) {
      _send({
        'toolResponse': {'functionResponses': responses},
      });
      _toolCallInProgress = false;
      onState(AiVoiceState.thinking, 'TrashBuddy is preparing a reply…');
      if (_assistantTurnComplete) {
        _scheduleListeningState();
      }
    } else {
      _toolCallInProgress = false;
    }
  }

  void _capturePreparedAction(dynamic response) {
    if (response is! Map || response['requiresConfirmation'] != true) return;
    final data = response['confirmation'];
    if (data is! Map || data['id'] == null) return;
    _pendingConfirmation = AiVoiceConfirmation(
      id: data['id'].toString(),
      summary:
          data['summary']?.toString() ??
          'Submit this missed-collection report?',
      expiresAt: DateTime.tryParse(data['expires_at']?.toString() ?? ''),
    );
    _lastFinalUtterance = '';
    onConfirmation(_pendingConfirmation);
  }

  Future<AiEtaSnapshot> fetchEta() async {
    final apiOverride = _apiOverride;
    final result = apiOverride != null
        ? await apiOverride('GET', '/api/ai/resident/eta')
        : await ApiService.request('GET', '/api/ai/resident/eta');
    final data = result['data'] is Map
        ? Map<String, dynamic>.from(result['data'] as Map)
        : <String, dynamic>{};
    final eta = AiEtaSnapshot.fromJson(data);
    onEta?.call(eta);
    return eta;
  }

  Future<Map<String, dynamic>> triagePhoto({
    required Uint8List bytes,
    String mimeType = 'image/jpeg',
    String notes = '',
  }) async {
    final body = {
      'imageBase64': base64Encode(bytes),
      'mimeType': mimeType,
      if (notes.trim().isNotEmpty) 'notes': notes.trim(),
    };
    final apiOverride = _apiOverride;
    final result = apiOverride != null
        ? await apiOverride('POST', '/api/ai/resident/triage-photo', body)
        : await ApiService.request(
            'POST',
            '/api/ai/resident/triage-photo',
            body,
          );
    final data = result['data'] is Map
        ? Map<String, dynamic>.from(result['data'] as Map)
        : <String, dynamic>{};
    _capturePreparedAction(data);
    return data;
  }

  Future<Map<String, dynamic>> confirmByTap() async {
    final confirmation = _pendingConfirmation;
    if (confirmation == null) {
      throw ApiException('There is no report waiting for confirmation.');
    }
    return _confirm(confirmation.id);
  }

  Future<Map<String, dynamic>> _confirm(String? id) async {
    if (_confirmationInFlight) {
      throw ApiException('Your confirmation is already being submitted.');
    }
    final confirmation = _pendingConfirmation;
    if (confirmation == null || id == null || id != confirmation.id) {
      throw ApiException(
        'There is no matching report waiting for confirmation.',
      );
    }
    if (_transcriptionTimer?.isActive == true) {
      await Future<void>.delayed(const Duration(milliseconds: 550));
    }
    if (!_isAffirmative(_lastFinalUtterance)) {
      throw ApiException(
        'Please say “yes, submit it” after TrashBuddy reads the report summary.',
      );
    }
    _confirmationInFlight = true;
    try {
      final result = await ApiService.request(
        'POST',
        '/api/ai/resident/confirm/${Uri.encodeComponent(id)}',
      );
      final created = result['data'];
      if (created is! Map || created['id'] == null) {
        throw ApiException(
          'Could not confirm that your report was saved. Please check My reports.',
        );
      }
      _pendingConfirmation = null;
      _lastFinalUtterance = '';
      onConfirmation(null);
      onMessage('Report submitted.');
      return Map<String, dynamic>.from(created);
    } finally {
      _confirmationInFlight = false;
    }
  }

  Future<Map<String, dynamic>> _cancel(String? id) async {
    final confirmation = _pendingConfirmation;
    if (confirmation == null || id == null || id != confirmation.id) {
      return {'cancelled': false, 'message': 'No matching report is waiting.'};
    }
    final result = await ApiService.request(
      'DELETE',
      '/api/ai/confirm/${Uri.encodeComponent(id)}',
    );
    _pendingConfirmation = null;
    _lastFinalUtterance = '';
    onConfirmation(null);
    onMessage('Report cancelled. Nothing was submitted.');
    return result;
  }

  bool _isAffirmative(String text) {
    final value = text
        .trim()
        .toLowerCase()
        .replaceAll(RegExp(r'[.!?,;:]+$'), '')
        .trim();
    if (value.isEmpty ||
        RegExp(
          r'\b(no|nope|cancel|stop|wait|later|don.t|do not)\b|ಬೇಡ|ಇಲ್ಲ|नहीं|मत|வேண்டாம்|ఇవద్దు|వద్దు|కాదు',
          caseSensitive: false,
          unicode: true,
        ).hasMatch(value)) {
      return false;
    }
    return RegExp(
      r'^(yes|yeah|yep|okay|ok|confirm|submit|do it|go ahead|please do|हाँ|हां|जी|ठीक है|कर दीजिए|ಹೌದು|ಸರಿ|ಮಾಡಿ|ஆம்|சரி|செய்யுங்கள்|అవును|సరే|చేయండి)(\b|\s|$)',
      caseSensitive: false,
      unicode: true,
    ).hasMatch(value);
  }

  void _send(Map<String, dynamic> message) {
    final override = _sendOverride;
    if (override != null) {
      override(message);
      return;
    }
    if (_socket?.readyState == WebSocket.open) {
      _socket!.add(jsonEncode(message));
    }
  }

  void _fail(String message) {
    if (_disposed || _closing || _failed) return;
    _failed = true;
    onState(AiVoiceState.error, message);
    onMessage(message, isError: true);
    unawaited(stop());
  }

  Future<void> stop() {
    _sessionGeneration++;
    final activeStop = _stoppingFuture;
    if (activeStop != null) return activeStop;
    if (_closing) return Future<void>.value();
    final future = _performStop();
    _stoppingFuture = future;
    return future.whenComplete(() {
      if (identical(_stoppingFuture, future)) {
        _stoppingFuture = null;
      }
    });
  }

  Future<void> _performStop() async {
    if (_closing) return;
    _closing = true;
    _setupTimer?.cancel();
    _setupTimer = null;
    _transcriptionTimer?.cancel();
    _transcriptionTimer = null;
    _listeningStateTimer?.cancel();
    _listeningStateTimer = null;
    _toolCallInProgress = false;
    final pending = _pendingConfirmation;
    if (pending != null) {
      unawaited(
        ApiService.request(
          'DELETE',
          '/api/ai/confirm/${Uri.encodeComponent(pending.id)}',
        ).catchError((_) => <String, dynamic>{}),
      );
      _pendingConfirmation = null;
      if (!_disposed) onConfirmation(null);
    }
    try {
      await _microphoneSubscription?.cancel().timeout(
        const Duration(seconds: 2),
      );
      _microphoneSubscription = null;
      if (_audioReady) {
        _audioReady = false;
        await _audioMethodChannel
            .invokeMethod('stop')
            .timeout(const Duration(seconds: 2));
      }
      final socket = _socket;
      _socket = null;
      if (socket != null && socket.readyState < WebSocket.closing) {
        await socket
            .close(
              WebSocketStatus.normalClosure,
              'Resident ended voice session',
            )
            .timeout(const Duration(seconds: 2));
      }
      _resetSessionState();
      if (!_disposed && !_failed) {
        onState(AiVoiceState.stopped, 'Voice session ended.');
      }
    } catch (_) {
      _resetSessionState();
      if (!_disposed && !_failed) {
        onState(AiVoiceState.stopped, 'Voice session ended.');
      }
    } finally {
      _closing = false;
    }
  }

  Future<void> dispose() async {
    _disposed = true;
    _sessionGeneration++;
    await stop();
  }
}
