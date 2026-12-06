import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';

import 'auth_service.dart';

enum RiderVoiceState { connecting, listening, thinking, speaking, error, stopped }

enum RiderVoiceErrorKind {
  permissionDenied,
  permissionPermanentlyDenied,
  offline,
  timeout,
  expiredSession,
  backendError,
}

class RiderVoiceTranscript {
  const RiderVoiceTranscript(this.speaker, this.text, {this.finalChunk = false});
  final String speaker;
  final String text;
  final bool finalChunk;
}

class RiderVoiceConfirmation {
  const RiderVoiceConfirmation({
    required this.id,
    required this.summary,
    required this.streetName,
    required this.locality,
    required this.note,
    required this.expiresAt,
  });

  final String id;
  final String summary;
  final String streetName;
  final String locality;
  final String note;
  final DateTime? expiresAt;
}

class RiderVoiceService {
  RiderVoiceService({
    required this.onState,
    required this.onTranscript,
    required this.onConfirmation,
    required this.onMessage,
  });

  static const MethodChannel _audioMethodChannel = MethodChannel(
    'com.example.driver_tracking_app/voice_audio',
  );
  static const EventChannel _micEventChannel = EventChannel(
    'com.example.driver_tracking_app/voice_audio_mic',
  );

  final void Function(
    RiderVoiceState state,
    String detail, {
    RiderVoiceErrorKind? errorKind,
  })
  onState;
  final void Function(RiderVoiceTranscript transcript) onTranscript;
  final void Function(RiderVoiceConfirmation? confirmation) onConfirmation;
  final void Function(String message, {bool isError}) onMessage;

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
  RiderVoiceConfirmation? _pendingConfirmation;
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

  RiderVoiceConfirmation? get pendingConfirmation => _pendingConfirmation;
  bool get canConfirmBySpeech => _isAffirmative(_lastFinalUtterance);

  @visibleForTesting
  bool get isAssistantSpeaking => _assistantSpeaking;

  @visibleForTesting
  String get lastFinalUtterance => _lastFinalUtterance;

  @visibleForTesting
  void configureTestHooks({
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

  Future<Map<String, dynamic>> _api(
    String method,
    String path, [
    Map<String, dynamic>? body,
  ]) {
    final override = _apiOverride;
    if (override != null) {
      return override(method, path, body);
    }
    return AuthService.request(method, path, body);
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
      onState(
        RiderVoiceState.connecting,
        'Checking microphone permission…',
      );

      final permission = await Permission.microphone.request();
      if (generation != _sessionGeneration || _disposed || _closing) return;
      if (!permission.isGranted) {
        if (permission.isPermanentlyDenied) {
          _fail(
            'Microphone access is blocked. Allow microphone access in phone settings to use TrashBuddy.',
            errorKind: RiderVoiceErrorKind.permissionPermanentlyDenied,
          );
        } else {
          _fail(
            'Microphone permission is required to talk to TrashBuddy.',
            errorKind: RiderVoiceErrorKind.permissionDenied,
          );
        }
        return;
      }

      onState(
        RiderVoiceState.connecting,
        'Connecting to your TrashBuddy session…',
      );

      final session = await _api('POST', '/api/ai/session/rider');
      if (generation != _sessionGeneration || _disposed || _closing) return;
      final token = session['token']?.toString();
      final setup = session['setup'];
      if (token == null || token.isEmpty || setup is! Map) {
        _fail(
          'The backend returned an incomplete voice session.',
          errorKind: RiderVoiceErrorKind.backendError,
        );
        return;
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
                'Rider ended voice session',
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
          debugPrint('[RiderVoiceService] WebSocket error: $error');
          _failError(error);
        },
        onDone: () {
          if (generation == _sessionGeneration &&
              !_closing &&
              !_disposed &&
              !_failed) {
            final code = socket.closeCode;
            final reason = socket.closeReason?.trim() ?? '';
            debugPrint(
              '[RiderVoiceService] WebSocket closed: code=$code reason=$reason',
            );
            if (code == WebSocketStatus.normalClosure ||
                code == WebSocketStatus.goingAway) {
              onState(
                RiderVoiceState.stopped,
                'Voice session ended. Tap Start again to continue.',
              );
              unawaited(stop());
            } else {
              final codeLabel = code == null ? 'connection lost' : 'code $code';
              final detail = reason.isNotEmpty
                  ? 'Voice session closed ($codeLabel): $reason'
                  : 'Voice connection closed unexpectedly ($codeLabel). Please try again.';
              _fail(detail, errorKind: RiderVoiceErrorKind.backendError);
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
            'Voice setup timed out. Check your connection and try again.',
            errorKind: RiderVoiceErrorKind.timeout,
          );
        }
      });
    } catch (error) {
      if (generation != _sessionGeneration || _disposed || _closing) return;
      _failError(error);
    }
  }

  void _handleFrame(dynamic frame) {
    try {
      final text = frame is String
          ? frame
          : utf8.decode(frame as List<int>, allowMalformed: true);
      final message = jsonDecode(text) as Map<String, dynamic>;
      _handleMessage(message);
    } catch (_) {
      _fail(
        'Could not read a voice response from TrashBuddy.',
        errorKind: RiderVoiceErrorKind.backendError,
      );
    }
  }

  void _handleMessage(Map<String, dynamic> message) {
    if (message['error'] is Map) {
      final error = message['error'] as Map;
      _fail(
        error['message']?.toString() ?? 'Gemini rejected the voice session.',
        errorKind: RiderVoiceErrorKind.backendError,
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
        onState(RiderVoiceState.listening, 'Listening · speak naturally');
      }
    }

    final content = message['serverContent'];
    if (content is Map) {
      final input = content['inputTranscription'];
      if (input is Map && input['text'] != null) {
        final incomingText = input['text'].toString();
        if (_assistantSpeaking &&
            _assistantTurnComplete &&
            incomingText.trim().isNotEmpty &&
            incomingText.trim() != _lastFinalUtterance) {
          _stopPlaybackImmediate();
        }
        _userUtterance = _mergeTranscript(_userUtterance, incomingText);
        final finished = input['finished'] == true;
        onTranscript(
          RiderVoiceTranscript('You', _userUtterance, finalChunk: finished),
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
                RiderVoiceTranscript(
                  'You',
                  settledUtterance,
                  finalChunk: true,
                ),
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
        onTranscript(RiderVoiceTranscript('TrashBuddy', _assistantUtterance));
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
            RiderVoiceTranscript(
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
            RiderVoiceTranscript(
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
        onState(RiderVoiceState.listening, 'Listening · speak naturally');
      }
    }
    if (message['goAway'] != null) {
      onState(
        RiderVoiceState.stopped,
        'This voice session has ended. Start again to continue.',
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
    onTranscript(
      RiderVoiceTranscript('You', settledUtterance, finalChunk: true),
    );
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
        RiderVoiceState.speaking,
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
            onError: (Object error) => _fail(
              'Could not read microphone audio: $error',
              errorKind: RiderVoiceErrorKind.backendError,
            ),
          );
      await _audioMethodChannel.invokeMethod('start');
      if (_disposed || _closing) return;
      _audioReady = true;
      onState(RiderVoiceState.listening, 'Listening · speak naturally');
    } catch (error) {
      _fail(
        'Could not start voice audio: $error',
        errorKind: RiderVoiceErrorKind.backendError,
      );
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
                debugPrint('[RiderVoiceService] playPcm failed: $error');
              }),
        );
      }
    } catch (error) {
      onMessage('Could not play audio response: $error', isError: true);
    }
  }

  void _stopPlaybackImmediate({String detail = 'Listening · speak naturally'}) {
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
          debugPrint('[RiderVoiceService] flushPlayback failed: $error');
        }),
      );
    }
    onState(RiderVoiceState.listening, detail);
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
        onState(RiderVoiceState.listening, 'Listening · speak naturally');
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
    onState(RiderVoiceState.thinking, 'Checking your route details…');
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
          response = await _confirm(
            args['confirmationId']?.toString(),
            requireSpokenAffirmative: true,
          );
        } else if (name == 'cancelPreparedAction') {
          response = await _cancel(args['confirmationId']?.toString());
        } else if (name == 'getAssignedRoute' ||
            name == 'getPendingRequests' ||
            name == 'prepareCollectionStatusUpdate' ||
            name == 'prepareServiceRequestStatusUpdate' ||
            name == 'prepareRouteIssue') {
          final result = await _api(
            'POST',
            '/api/ai/rider/tools/$name',
            {'arguments': args},
          );
          response = result['data'] ?? result;
          _capturePreparedAction(response);
        } else {
          response = {
            'error': 'That action is not available in the rider app.',
          };
        }
      } catch (error) {
        response = {'error': error.toString()};
        if (error is SessionExpired) {
          _failError(error);
          break;
        }
      }
      responses.add({
        'id': id,
        'name': name,
        'response': _normalizeToolResponsePayload(name, response),
      });
    }
    if (_isTransportOpen && !_disposed && !_closing && !_failed) {
      _send({
        'toolResponse': {'functionResponses': responses},
      });
      _toolCallInProgress = false;
      onState(RiderVoiceState.thinking, 'TrashBuddy is preparing a reply…');
      if (_assistantTurnComplete) {
        _scheduleListeningState();
      }
    } else {
      _toolCallInProgress = false;
    }
  }

  /// Gemini Live expects FunctionResponse.response to be a JSON object (Struct),
  /// never a bare JSON array or scalar.
  Map<String, dynamic> _normalizeToolResponsePayload(
    String name,
    dynamic response,
  ) {
    if (response is Map<String, dynamic>) return response;
    if (response is Map) return Map<String, dynamic>.from(response);
    if (response is List) {
      final listKey = switch (name) {
        'getAssignedRoute' => 'streets',
        'getPendingRequests' => 'requests',
        _ => 'items',
      };
      return {'count': response.length, listKey: response};
    }
    if (response == null) return <String, dynamic>{};
    return {'result': response};
  }

  void _capturePreparedAction(dynamic response) {
    if (response is! Map || response['requiresConfirmation'] != true) return;
    final data = response['confirmation'];
    if (data is! Map || data['id'] == null) return;
    _pendingConfirmation = RiderVoiceConfirmation(
      id: data['id'].toString(),
      summary:
          data['summary']?.toString() ??
          'Confirm this update?',
      streetName: response['streetName']?.toString() ?? '',
      locality: response['locality']?.toString() ?? '',
      note:
          response['note']?.toString() ??
          response['reason']?.toString() ??
          '',
      expiresAt: DateTime.tryParse(data['expires_at']?.toString() ?? ''),
    );
    _lastFinalUtterance = '';
    onConfirmation(_pendingConfirmation);
  }

  Future<Map<String, dynamic>> confirmByTap() async {
    final confirmation = _pendingConfirmation;
    if (confirmation == null) {
      throw const RiderApiException(
        'There is no collection update waiting for confirmation.',
      );
    }
    return _confirm(confirmation.id, requireSpokenAffirmative: false);
  }

  Future<Map<String, dynamic>> cancelByTap() async {
    final confirmation = _pendingConfirmation;
    if (confirmation == null) {
      return {'cancelled': false};
    }
    return _cancel(confirmation.id);
  }

  Future<Map<String, dynamic>> _confirm(
    String? id, {
    required bool requireSpokenAffirmative,
  }) async {
    if (_confirmationInFlight) {
      throw const RiderApiException(
        'Your collection update is already being saved.',
      );
    }
    final confirmation = _pendingConfirmation;
    if (confirmation == null || id == null || id != confirmation.id) {
      throw const RiderApiException(
        'There is no matching collection update waiting for confirmation.',
      );
    }
    if (requireSpokenAffirmative) {
      if (_transcriptionTimer?.isActive == true) {
        await Future<void>.delayed(const Duration(milliseconds: 550));
      }
      if (!_isAffirmative(_lastFinalUtterance)) {
        throw const RiderApiException(
          'Please say “yes, confirm” after TrashBuddy reads the street and note.',
        );
      }
    }
    _confirmationInFlight = true;
    try {
      final result = await _api(
        'POST',
        '/api/ai/rider/confirm/${Uri.encodeComponent(id)}',
      );
      final saved = result['data'];
      if (saved is! Map || saved['id'] == null) {
        throw const RiderApiException(
          'Could not confirm that the collection update was saved.',
        );
      }
      _pendingConfirmation = null;
      _lastFinalUtterance = '';
      onConfirmation(null);
      final savedLabel = saved['category'] != null
          ? 'Service request updated.'
          : 'Collection update saved.';
      onMessage(savedLabel);
      return Map<String, dynamic>.from(saved);
    } finally {
      _confirmationInFlight = false;
    }
  }

  Future<Map<String, dynamic>> _cancel(String? id) async {
    final confirmation = _pendingConfirmation;
    if (confirmation == null || id == null || id != confirmation.id) {
      return {'cancelled': false, 'message': 'No matching update is waiting.'};
    }
    final result = await _api(
      'DELETE',
      '/api/ai/confirm/${Uri.encodeComponent(id)}',
    );
    _pendingConfirmation = null;
    _lastFinalUtterance = '';
    onConfirmation(null);
    onMessage('Collection update cancelled. Nothing was saved.');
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
      r'^(yes|yeah|yep|okay|ok|confirm|submit|done|collected|mark it|do it|go ahead|please do|हाँ|हां|जी|ठीक है|कर दीजिए|ಹೌದು|ಸರಿ|ಮಾಡಿ|ஆம்|சரி|செய்யுங்கள்|అవును|సరే|చేయండి)(\b|\s|$)',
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

  void _failError(Object error) {
    if (error is SessionExpired) {
      _fail(error.toString(), errorKind: RiderVoiceErrorKind.expiredSession);
    } else if (error is TimeoutException) {
      _fail(
        error.message ?? 'Connection timed out. Please try again.',
        errorKind: RiderVoiceErrorKind.timeout,
      );
    } else if (error is SocketException) {
      _fail(
        'No internet connection. Check your mobile data or Wi-Fi and try again.',
        errorKind: RiderVoiceErrorKind.offline,
      );
    } else if (error is RiderApiException) {
      final kind = switch (error.kind) {
        RiderApiErrorKind.network => RiderVoiceErrorKind.offline,
        RiderApiErrorKind.timeout => RiderVoiceErrorKind.timeout,
        RiderApiErrorKind.unauthorized => RiderVoiceErrorKind.expiredSession,
        RiderApiErrorKind.forbidden ||
        RiderApiErrorKind.server => RiderVoiceErrorKind.backendError,
      };
      _fail(error.message, errorKind: kind);
    } else {
      _fail(
        'Voice connection failed. Check your connection and try again.',
        errorKind: RiderVoiceErrorKind.backendError,
      );
    }
  }

  void _fail(String message, {required RiderVoiceErrorKind errorKind}) {
    if (_disposed) return;
    _failed = true;
    onState(RiderVoiceState.error, message, errorKind: errorKind);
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
        _api(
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
              'Rider ended voice session',
            )
            .timeout(const Duration(seconds: 2));
      }
      _resetSessionState();
      if (!_disposed && !_failed) {
        onState(RiderVoiceState.stopped, 'Voice session ended.');
      }
    } catch (_) {
      _resetSessionState();
      if (!_disposed && !_failed) {
        onState(RiderVoiceState.stopped, 'Voice session ended.');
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
