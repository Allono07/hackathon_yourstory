import 'dart:convert';
import 'dart:typed_data';

import 'package:driver_tracking_app/services/auth_service.dart';
import 'package:driver_tracking_app/services/rider_voice_service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('RiderVoiceService', () {
    test(
      'streams audio continuously and supports spoken interruptions',
      () async {
        final states = <RiderVoiceState>[];
        final sent = <Map<String, dynamic>>[];

        final service = RiderVoiceService(
          onState: (state, _, {errorKind}) => states.add(state),
          onTranscript: (_) {},
          onConfirmation: (_) {},
          onMessage: (_, {bool? isError}) {},
        );
        addTearDown(service.dispose);
        service.configureTestHooks(onSend: sent.add);

        service.handleServerMessageForTest({'setupComplete': {}});
        expect(states.last, RiderVoiceState.listening);

        final chunk1 = Uint8List.fromList([1, 2, 3, 4]);
        service.handleMicrophoneChunkForTest(chunk1);
        expect(sent.last['realtimeInput']?['audio']?['data'], base64Encode(chunk1));

        // Assistant speaks; full-duplex mic continues streaming.
        service.handleServerMessageForTest({
          'serverContent': {
            'outputTranscription': {'text': 'You have 2 streets assigned.'},
          },
        });
        expect(service.isAssistantSpeaking, isTrue);
        expect(states.last, RiderVoiceState.speaking);

        final bargeInChunk = Uint8List.fromList([7, 8, 9, 10]);
        service.handleMicrophoneChunkForTest(bargeInChunk);
        expect(
          sent.last['realtimeInput']?['audio']?['data'],
          base64Encode(bargeInChunk),
        );

        // Spoken barge-in via Gemini interrupted flag.
        service.handleServerMessageForTest({
          'serverContent': {'interrupted': true, 'turnComplete': true},
        });
        expect(service.isAssistantSpeaking, isFalse);
        expect(states.last, RiderVoiceState.listening);

        // Tail-end spoken barge-in after turnComplete while speaker drains.
        service.handleServerMessageForTest({
          'serverContent': {
            'outputTranscription': {'text': 'First street is 12th Main.'},
            'turnComplete': true,
          },
        });
        expect(service.isAssistantSpeaking, isTrue);

        service.handleServerMessageForTest({
          'serverContent': {
            'inputTranscription': {'text': 'Next street please'},
          },
        });
        expect(service.isAssistantSpeaking, isFalse);
        expect(states.last, RiderVoiceState.listening);
      },
    );

    test(
      'requires explicit spoken confirmation before committing collection update',
      () async {
        RiderVoiceConfirmation? latestConfirmation;
        final sent = <Map<String, dynamic>>[];
        final apiCalls = <String>[];
        final messages = <String>[];

        final service = RiderVoiceService(
          onState: (_, _, {errorKind}) {},
          onTranscript: (_) {},
          onConfirmation: (c) => latestConfirmation = c,
          onMessage: (m, {bool? isError}) => messages.add(m),
        );
        addTearDown(service.dispose);

        service.configureTestHooks(
          onSend: sent.add,
          onApiRequest: (method, path, [body]) async {
            apiCalls.add('$method $path');
            if (path == '/api/ai/rider/tools/prepareCollectionStatusUpdate') {
              return {
                'data': {
                  'requiresConfirmation': true,
                  'streetName': '12th Main Road',
                  'locality': 'Indiranagar',
                  'note': 'Dry waste picked up',
                  'confirmation': {
                    'id': '11111111-1111-4111-8111-111111111111',
                    'summary':
                        'Mark 12th Main Road, Indiranagar as collected (note: Dry waste picked up)',
                    'expires_at': '2026-12-06T01:30:00.000Z',
                  },
                },
              };
            }
            if (path ==
                '/api/ai/rider/confirm/11111111-1111-4111-8111-111111111111') {
              return {
                'data': {
                  'id': 'event-1',
                  'status': 'completed',
                  'street_id': 'street-1',
                },
              };
            }
            return {'cancelled': true};
          },
        );

        service.handleServerMessageForTest({'setupComplete': {}});

        // 1. Prepare collection update.
        service.handleServerMessageForTest({
          'toolCall': {
            'functionCalls': [
              {
                'id': 'call-1',
                'name': 'prepareCollectionStatusUpdate',
                'args': {'streetId': 'street-1', 'note': 'Dry waste picked up'},
              },
            ],
          },
        });
        await Future<void>.delayed(const Duration(milliseconds: 20));
        expect(latestConfirmation, isNotNull);
        expect(latestConfirmation!.streetName, '12th Main Road');
        expect(latestConfirmation!.note, 'Dry waste picked up');

        // 2. Attempting voice confirm without spoken yes is rejected.
        service.handleServerMessageForTest({
          'toolCall': {
            'functionCalls': [
              {
                'id': 'call-2',
                'name': 'confirmPreparedAction',
                'args': {
                  'confirmationId': '11111111-1111-4111-8111-111111111111',
                },
              },
            ],
          },
        });
        await Future<void>.delayed(const Duration(milliseconds: 20));
        expect(
          apiCalls.where((c) => c.contains('/confirm/')),
          isEmpty,
        );
        expect(
          sent.last['toolResponse']['functionResponses'][0]['response']['error'],
          contains('yes, confirm'),
        );

        // 3. Rider speaks confirmation ("ಹೌದು") -> commit succeeds.
        service.handleServerMessageForTest({
          'serverContent': {
            'inputTranscription': {'text': 'ಹೌದು', 'finished': true},
          },
        });
        service.handleServerMessageForTest({
          'toolCall': {
            'functionCalls': [
              {
                'id': 'call-3',
                'name': 'confirmPreparedAction',
                'args': {
                  'confirmationId': '11111111-1111-4111-8111-111111111111',
                },
              },
            ],
          },
        });
        await Future<void>.delayed(const Duration(milliseconds: 20));

        expect(
          apiCalls,
          contains(
            'POST /api/ai/rider/confirm/11111111-1111-4111-8111-111111111111',
          ),
        );
        expect(latestConfirmation, isNull);
        expect(messages, contains('Collection update saved.'));
      },
    );

    test(
      'surfaces expired session error kind when backend token request throws SessionExpired',
      () async {
        RiderVoiceState? lastState;
        RiderVoiceErrorKind? lastErrorKind;

        final service = RiderVoiceService(
          onState: (state, _, {errorKind}) {
            lastState = state;
            lastErrorKind = errorKind;
          },
          onTranscript: (_) {},
          onConfirmation: (_) {},
          onMessage: (_, {bool? isError}) {},
        );
        addTearDown(service.dispose);
        service.configureTestHooks(
          onSend: (_) {},
          onApiRequest: (method, path, [body]) async {
            throw SessionExpired();
          },
        );

        // Trigger SessionExpired during tool call handling.
        service.handleServerMessageForTest({
          'toolCall': {
            'functionCalls': [
              {'id': 'call-1', 'name': 'getAssignedRoute', 'args': {}},
            ],
          },
        });
        await Future<void>.delayed(const Duration(milliseconds: 20));

        expect(lastState, RiderVoiceState.error);
        expect(lastErrorKind, RiderVoiceErrorKind.expiredSession);
      },
    );

    test(
      'wraps list tool responses as JSON objects for Gemini FunctionResponse',
      () async {
        final sent = <Map<String, dynamic>>[];

        final service = RiderVoiceService(
          onState: (_, _, {errorKind}) {},
          onTranscript: (_) {},
          onConfirmation: (_) {},
          onMessage: (_, {bool? isError}) {},
        );
        addTearDown(service.dispose);
        service.configureTestHooks(
          onSend: sent.add,
          onApiRequest: (method, path, [body]) async {
            if (path == '/api/ai/rider/tools/getAssignedRoute') {
              return {
                'data': [
                  {
                    'id': 'street-1',
                    'street_name': '12th Main Road',
                    'locality': 'Indiranagar',
                    'active': true,
                  },
                ],
              };
            }
            if (path == '/api/ai/rider/tools/getPendingRequests') {
              return {
                'data': [
                  {'id': 'req-1', 'status': 'open'},
                ],
              };
            }
            return {'data': {}};
          },
        );

        service.handleServerMessageForTest({'setupComplete': {}});
        service.handleServerMessageForTest({
          'toolCall': {
            'functionCalls': [
              {'id': 'call-route', 'name': 'getAssignedRoute', 'args': {}},
              {'id': 'call-req', 'name': 'getPendingRequests', 'args': {}},
            ],
          },
        });
        await Future<void>.delayed(const Duration(milliseconds: 20));

        final toolResponses =
            sent.last['toolResponse']?['functionResponses'] as List?;
        expect(toolResponses, hasLength(2));
        expect(toolResponses![0]['response'], isA<Map<String, dynamic>>());
        expect(toolResponses[0]['response']['count'], 1);
        expect(toolResponses[0]['response']['streets'], hasLength(1));
        expect(toolResponses[1]['response'], isA<Map<String, dynamic>>());
        expect(toolResponses[1]['response']['count'], 1);
        expect(toolResponses[1]['response']['requests'], hasLength(1));
      },
    );

    test(
      'supports preparing and confirming service request status updates by voice',
      () async {
        final apiCalls = <String>[];
        final messages = <String>[];
        RiderVoiceConfirmation? latestConfirmation;

        final service = RiderVoiceService(
          onState: (_, _, {errorKind}) {},
          onTranscript: (_) {},
          onConfirmation: (c) => latestConfirmation = c,
          onMessage: (m, {bool? isError}) => messages.add(m),
        );
        addTearDown(service.dispose);
        service.configureTestHooks(
          onSend: (_) {},
          onApiRequest: (method, path, [body]) async {
            apiCalls.add('$method $path');
            if (path == '/api/ai/rider/tools/prepareServiceRequestStatusUpdate') {
              return {
                'data': {
                  'requiresConfirmation': true,
                  'requestId': 'req-1',
                  'status': 'resolved',
                  'streetName': '12th Main',
                  'locality': 'SG Palya',
                  'note': 'Picked up',
                  'confirmation': {
                    'id': '33333333-3333-4333-8333-333333333333',
                    'summary':
                        'Mark missed collection request at 12th Main, SG Palya as resolved',
                    'expires_at': '2026-12-06T03:00:00.000Z',
                  },
                },
              };
            }
            if (path ==
                '/api/ai/rider/confirm/33333333-3333-4333-8333-333333333333') {
              return {
                'data': {
                  'id': 'req-1',
                  'category': 'MISSED_COLLECTION',
                  'status': 'resolved',
                },
              };
            }
            return {'data': {}};
          },
        );

        service.handleServerMessageForTest({'setupComplete': {}});
        service.handleServerMessageForTest({
          'toolCall': {
            'functionCalls': [
              {
                'id': 'call-1',
                'name': 'prepareServiceRequestStatusUpdate',
                'args': {
                  'requestId': 'req-1',
                  'status': 'resolved',
                  'note': 'Picked up',
                },
              },
            ],
          },
        });
        await Future<void>.delayed(const Duration(milliseconds: 20));
        expect(latestConfirmation, isNotNull);

        service.handleServerMessageForTest({
          'serverContent': {
            'inputTranscription': {'text': 'yes confirm', 'finished': true},
          },
        });
        service.handleServerMessageForTest({
          'toolCall': {
            'functionCalls': [
              {
                'id': 'call-2',
                'name': 'confirmPreparedAction',
                'args': {
                  'confirmationId': '33333333-3333-4333-8333-333333333333',
                },
              },
            ],
          },
        });
        await Future<void>.delayed(const Duration(milliseconds: 20));

        expect(
          apiCalls,
          contains(
            'POST /api/ai/rider/confirm/33333333-3333-4333-8333-333333333333',
          ),
        );
        expect(latestConfirmation, isNull);
        expect(messages, contains('Service request updated.'));
      },
    );
  });
}
