import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:resident_app/screens/ai_voice_screen.dart';
import 'package:resident_app/services/ai_voice_service.dart';

void main() {
  group('AiVoiceService full-duplex voice and barge-in', () {
    test(
      'streams microphone audio continuously across turns and while assistant speaks',
      () async {
        final states = <AiVoiceState>[];
        final transcripts = <AiVoiceTranscript>[];
        final sent = <Map<String, dynamic>>[];

        final service = AiVoiceService(
          onState: (state, _) => states.add(state),
          onTranscript: transcripts.add,
          onConfirmation: (_) {},
          onMessage: (_, {isError}) {},
        );
        addTearDown(service.dispose);
        service.configureTestTransport(onSend: sent.add);

        service.handleServerMessageForTest({'setupComplete': {}});
        expect(states.last, AiVoiceState.listening);

        // Turn 1 user audio.
        final chunk1 = Uint8List.fromList([1, 2, 3, 4]);
        service.handleMicrophoneChunkForTest(chunk1);
        expect(sent.length, 1);
        expect(sent.last['realtimeInput']?['audio']?['data'], base64Encode(chunk1));

        // Assistant responds with audio + transcription.
        final silentPcm = base64Encode(Uint8List(960));
        service.handleServerMessageForTest({
          'serverContent': {
            'outputTranscription': {'text': 'Hello there!'},
            'modelTurn': {
              'parts': [
                {
                  'inlineData': {
                    'mimeType': 'audio/pcm;rate=24000',
                    'data': silentPcm,
                  },
                },
              ],
            },
          },
        });

        expect(service.isAssistantSpeaking, isTrue);
        expect(states.last, AiVoiceState.speaking);

        // Full-duplex: mic keeps streaming during assistant playback so user can
        // interrupt hands-free by speaking anytime.
        final bargeInChunk = Uint8List.fromList([7, 8, 9, 10]);
        service.handleMicrophoneChunkForTest(bargeInChunk);
        expect(
          sent.last['realtimeInput']?['audio']?['data'],
          base64Encode(bargeInChunk),
        );

        // Turn completes normally.
        service.handleServerMessageForTest({
          'serverContent': {'turnComplete': true},
        });

        // Delayed final transcription must not stall return to listening.
        service.handleServerMessageForTest({
          'serverContent': {
            'inputTranscription': {'text': 'Hello', 'finished': true},
          },
        });

        await Future<void>.delayed(const Duration(milliseconds: 300));

        expect(service.isAssistantSpeaking, isFalse);
        expect(states.last, AiVoiceState.listening);

        // Turn 2 audio continues streaming.
        final chunk2 = Uint8List.fromList([5, 6, 7, 8]);
        service.handleMicrophoneChunkForTest(chunk2);
        expect(
          sent.last['realtimeInput']?['audio']?['data'],
          base64Encode(chunk2),
        );
      },
    );

    test(
      'immediately clears speaking state on Gemini interrupted barge-in',
      () async {
        final states = <AiVoiceState>[];
        final sent = <Map<String, dynamic>>[];

        final service = AiVoiceService(
          onState: (state, _) => states.add(state),
          onTranscript: (_) {},
          onConfirmation: (_) {},
          onMessage: (_, {isError}) {},
        );
        addTearDown(service.dispose);
        service.configureTestTransport(onSend: sent.add);

        service.handleServerMessageForTest({'setupComplete': {}});
        service.handleServerMessageForTest({
          'serverContent': {
            'outputTranscription': {'text': 'Speaking...'},
          },
        });
        expect(service.isAssistantSpeaking, isTrue);
        expect(states.last, AiVoiceState.speaking);

        service.handleServerMessageForTest({
          'serverContent': {'interrupted': true, 'turnComplete': true},
        });

        expect(service.isAssistantSpeaking, isFalse);
        expect(states.last, AiVoiceState.listening);

        final chunk = Uint8List.fromList([9, 10, 11, 12]);
        service.handleMicrophoneChunkForTest(chunk);
        expect(
          sent.last['realtimeInput']?['audio']?['data'],
          base64Encode(chunk),
        );
      },
    );

    test('resumes listening when a tool call is cancelled', () async {
      final states = <AiVoiceState>[];
      final sent = <Map<String, dynamic>>[];

      final service = AiVoiceService(
        onState: (state, _) => states.add(state),
        onTranscript: (_) {},
        onConfirmation: (_) {},
        onMessage: (_, {isError}) {},
      );
      addTearDown(service.dispose);
      service.configureTestTransport(onSend: sent.add);

      service.handleServerMessageForTest({'setupComplete': {}});
      service.handleServerMessageForTest({
        'toolCall': {
          'functionCalls': [
            {'id': 'call-1', 'name': 'unknownTool', 'args': {}},
          ],
        },
      });

      service.handleServerMessageForTest({
        'toolCallCancellation': {
          'ids': ['call-1'],
        },
      });

      expect(states.last, AiVoiceState.listening);

      final chunk = Uint8List.fromList([13, 14, 15, 16]);
      service.handleMicrophoneChunkForTest(chunk);
      expect(
        sent.last['realtimeInput']?['audio']?['data'],
        base64Encode(chunk),
      );
    });

    test(
      'emits map snapshot with user and rider coordinates when getVehicleStatus runs',
      () async {
        AiVehicleMapSnapshot? latestSnapshot;
        final sent = <Map<String, dynamic>>[];

        final service = AiVoiceService(
          onState: (_, _) {},
          onTranscript: (_) {},
          onConfirmation: (_) {},
          onMessage: (_, {isError}) {},
          onVehicleStatus: (snapshot) => latestSnapshot = snapshot,
        );
        addTearDown(service.dispose);
        service.configureTestTransport(
          onSend: sent.add,
          onApiRequest: (method, path, [body]) async {
            if (path == '/api/ai/resident/tools/getVehicleStatus') {
              return {
                'data': {
                  'assigned': true,
                  'fresh': true,
                  'distanceMeters': 245,
                  'resident': {
                    'latitude': 12.933,
                    'longitude': 77.605,
                    'street': '12th Main',
                    'locality': 'SG Palya',
                  },
                  'vehicle': {
                    'riderId': 'rider-1',
                    'riderName': 'Ramesh',
                    'vehicleNumber': 'KA-01-1111',
                  },
                  'location': {'latitude': 12.935, 'longitude': 77.606},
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
              {'id': 'call-map', 'name': 'getVehicleStatus', 'args': {}},
            ],
          },
        });
        await Future<void>.delayed(const Duration(milliseconds: 20));

        expect(latestSnapshot, isNotNull);
        expect(latestSnapshot!.assigned, isTrue);
        expect(latestSnapshot!.residentLat, 12.933);
        expect(latestSnapshot!.riderLat, 12.935);
        expect(latestSnapshot!.vehicleNumber, 'KA-01-1111');
        expect(latestSnapshot!.distanceMeters, 245);
      },
    );

    test('emits ETA snapshot when getPredictedArrival tool runs and triagePhoto captures confirmation', () async {
      AiEtaSnapshot? latestEta;
      AiVoiceConfirmation? latestConfirmation;

      final service = AiVoiceService(
        onState: (_, _) {},
        onTranscript: (_) {},
        onConfirmation: (c) => latestConfirmation = c,
        onMessage: (_, {isError}) {},
        onEta: (eta) => latestEta = eta,
      );
      addTearDown(service.dispose);
      service.configureTestTransport(
        onSend: (_) {},
        onApiRequest: (method, path, [body]) async {
          if (path == '/api/ai/resident/tools/getPredictedArrival') {
            return {
              'data': {
                'assigned': true,
                'fresh': true,
                'estimatedMinutes': 4,
                'speedKmh': 18,
                'historicalWindow': {'sampleCount': 5, 'label': '8:10 AM – 8:30 AM'},
                'summary': 'KA-01-1234 is ~4 min away.',
              },
            };
          }
          if (path == '/api/ai/resident/triage-photo') {
            return {
              'data': {
                'triage': {'category': 'OVERFLOWING_BIN', 'severity': 'high'},
                'duplicates': [{'id': 'dup-1', 'distanceMeters': 25}],
                'photoUrl': 'https://storage.example/test.jpg',
                'requiresConfirmation': true,
                'confirmation': {
                  'id': '44444444-4444-4444-8444-444444444444',
                  'summary': 'overflowing bin (high): Bin full near gate',
                },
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
            {'id': 'call-eta', 'name': 'getPredictedArrival', 'args': {}},
          ],
        },
      });
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(latestEta?.estimatedMinutes, 4);
      expect(latestEta?.historicalWindowLabel, '8:10 AM – 8:30 AM');

      final triageRes = await service.triagePhoto(bytes: Uint8List.fromList([1, 2, 3]));
      expect(triageRes['photoUrl'], 'https://storage.example/test.jpg');
      expect(latestConfirmation?.id, '44444444-4444-4444-8444-444444444444');
    });

    test('handles requestPhotoCapture and prepareServiceRequestReport tool calls', () async {
      String? requestedSource;
      String? requestedReason;
      AiVoiceConfirmation? confirmation;
      final sent = <Map<String, dynamic>>[];

      final service = AiVoiceService(
        onState: (_, _) {},
        onTranscript: (_) {},
        onConfirmation: (c) => confirmation = c,
        onMessage: (_, {isError}) {},
        onPhotoCaptureRequested: (source, reason) {
          requestedSource = source;
          requestedReason = reason;
        },
      );
      addTearDown(service.dispose);
      service.configureTestTransport(
        onSend: sent.add,
        onApiRequest: (method, path, [body]) async {
          if (path == '/api/ai/resident/tools/prepareServiceRequestReport') {
            return {
              'data': {
                'requiresConfirmation': true,
                'category': 'ROUTE_ISSUE',
                'confirmation': {
                  'id': '66666666-6666-4666-8666-666666666666',
                  'summary': 'Route / road issue report: Broken pothole near gate 2',
                },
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
              'id': 'call-photo',
              'name': 'requestPhotoCapture',
              'args': {'source': 'camera', 'reason': 'Snap the broken pothole'},
            },
            {
              'id': 'call-issue',
              'name': 'prepareServiceRequestReport',
              'args': {
                'category': 'ROUTE_ISSUE',
                'description': 'Broken pothole near gate 2',
              },
            },
          ],
        },
      });
      await Future<void>.delayed(const Duration(milliseconds: 20));

      expect(requestedSource, 'camera');
      expect(requestedReason, 'Snap the broken pothole');
      expect(confirmation?.id, '66666666-6666-4666-8666-666666666666');
      expect(confirmation?.summary, contains('Broken pothole'));
    });

    test('stop transitions to stopped without emitting error messages', () async {
      final states = <AiVoiceState>[];
      final errors = <String>[];

      final service = AiVoiceService(
        onState: (state, _) => states.add(state),
        onTranscript: (_) {},
        onConfirmation: (_) {},
        onMessage: (message, {isError = false}) {
          if (isError == true) errors.add(message);
        },
      );
      addTearDown(service.dispose);
      service.configureTestTransport(onSend: (_) {});

      service.handleServerMessageForTest({'setupComplete': {}});
      await service.stop();

      expect(states.last, AiVoiceState.stopped);
      expect(errors, isEmpty);
    });

    testWidgets(
      'AiVoiceScreen renders Rider-style End voice session button and stops without red error snackbar',
      (tester) async {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(
              const MethodChannel('com.example.resident_app/voice_audio'),
              (call) async => true,
            );
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(
              const MethodChannel('flutter.baseflow.com/permissions/methods'),
              (call) async {
                if (call.method == 'requestPermissions') {
                  return <int, int>{7: 0}; // denied quickly without plugin crash
                }
                return 0;
              },
            );
        addTearDown(() {
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
              .setMockMethodCallHandler(
                const MethodChannel('com.example.resident_app/voice_audio'),
                null,
              );
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
              .setMockMethodCallHandler(
                const MethodChannel('flutter.baseflow.com/permissions/methods'),
                null,
              );
        });

        await tester.pumpWidget(
          MaterialApp(
            home: Builder(
              builder: (context) => Scaffold(
                body: Center(
                  child: FilledButton(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const AiVoiceScreen()),
                    ),
                    child: const Text('Open AI'),
                  ),
                ),
              ),
            ),
          ),
        );

        await tester.tap(find.text('Open AI'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));

        expect(find.text('End voice session'), findsOneWidget);
        expect(find.byIcon(Icons.stop_rounded), findsOneWidget);

        await tester.tap(find.text('End voice session'));
        await tester.pumpAndSettle();

        expect(find.text('AI assistant talking stopped.'), findsOneWidget);
        expect(find.textContaining('Microphone access'), findsNothing);
      },
    );
  });
}
