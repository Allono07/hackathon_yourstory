import 'dart:async';

import 'package:flutter/material.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:provider/provider.dart';

import '../providers/driver_provider.dart';
import '../services/auth_service.dart';
import '../services/rider_push_service.dart';
import '../services/rider_voice_service.dart';
import 'login_screen.dart';

class RiderVoiceScreen extends StatefulWidget {
  const RiderVoiceScreen({super.key});

  @override
  State<RiderVoiceScreen> createState() => _RiderVoiceScreenState();
}

class _RiderVoiceScreenState extends State<RiderVoiceScreen>
    with SingleTickerProviderStateMixin {
  late final RiderVoiceService _voice;
  late final AnimationController _pulse;
  RiderVoiceState _state = RiderVoiceState.connecting;
  RiderVoiceErrorKind? _errorKind;
  String _detail = 'Checking microphone permission…';
  RiderVoiceConfirmation? _confirmation;
  final List<_TranscriptLine> _transcript = [];
  bool _submitting = false;
  bool _endingByUser = false;

  @override
  void initState() {
    super.initState();
    _pulse = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1100),
      lowerBound: .93,
      upperBound: 1.07,
    )..repeat(reverse: true);
    _voice = RiderVoiceService(
      onState: (state, detail, {errorKind}) {
        if (!mounted) return;
        setState(() {
          _state = state;
          _detail = detail;
          _errorKind = state == RiderVoiceState.error ? errorKind : null;
        });
      },
      onTranscript: _updateTranscript,
      onConfirmation: (confirmation) {
        if (mounted) {
          setState(() => _confirmation = confirmation);
        }
      },
      onMessage: (message, {isError = false}) {
        if (!mounted || _endingByUser || isError) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(message),
            backgroundColor: const Color(0xFF145DA0),
          ),
        );
      },
    );
    unawaited(_voice.start());
  }

  void _updateTranscript(RiderVoiceTranscript update) {
    if (!mounted || update.text.trim().isEmpty) return;
    setState(() {
      final existingIndex = _transcript.lastIndexWhere(
        (line) => line.speaker == update.speaker && !line.finalized,
      );
      if (existingIndex >= 0) {
        _transcript[existingIndex].text = update.text;
        if (update.finalChunk) {
          _transcript[existingIndex].finalized = true;
        }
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

  Future<void> _confirmByTap() async {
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
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  Future<void> _cancelByTap() async {
    if (_submitting || _confirmation == null) return;
    setState(() => _submitting = true);
    try {
      await _voice.cancelByTap();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  Future<void> _signInAgain() async {
    await _voice.stop();
    try {
      await RiderPushService.unregisterCurrentInstallation();
      await AuthService.logout();
    } catch (_) {}
    if (!mounted) return;
    await context.read<DriverProvider>().setLoggedIn(false);
    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (_) => false,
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
        backgroundColor: Color(0xFF145DA0),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  @override
  void dispose() {
    _pulse.dispose();
    unawaited(_voice.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final isListening = _state == RiderVoiceState.listening;
    final isSpeaking = _state == RiderVoiceState.speaking;
    final isActive = isListening || isSpeaking;
    final isError = _state == RiderVoiceState.error;
    final isBusy =
        _state == RiderVoiceState.connecting ||
        _state == RiderVoiceState.thinking;

    final statusTitle = switch (_state) {
      RiderVoiceState.connecting => 'Connecting…',
      RiderVoiceState.listening => 'Listening',
      RiderVoiceState.thinking => 'Checking route…',
      RiderVoiceState.speaking => 'TrashBuddy speaking',
      RiderVoiceState.error => _errorHeading(_errorKind),
      RiderVoiceState.stopped => 'Session ended',
    };

    return Scaffold(
      appBar: AppBar(
        title: const Text(
          'TrashBuddy • Rider Voice',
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
                padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
                children: [
                  Container(
                    padding: const EdgeInsets.fromLTRB(18, 20, 18, 20),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(26),
                      gradient: LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: isError
                            ? [const Color(0xFF8B1E1E), const Color(0xFF5F1111)]
                            : isSpeaking
                            ? [const Color(0xFF145DA0), const Color(0xFF0B3C6D)]
                            : const [Color(0xFF145DA0), Color(0xFF195C20)],
                      ),
                    ),
                    child: Column(
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 14,
                                vertical: 7,
                              ),
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: .16),
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(
                                  color: Colors.white.withValues(alpha: .35),
                                ),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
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
                                    const SizedBox(width: 8),
                                  ] else ...[
                                    Container(
                                      width: 10,
                                      height: 10,
                                      decoration: BoxDecoration(
                                        shape: BoxShape.circle,
                                        color: isError
                                            ? const Color(0xFFFFB4AB)
                                            : isListening
                                            ? const Color(0xFF8EF59A)
                                            : const Color(0xFFFFD600),
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                  ],
                                  Text(
                                    statusTitle,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontWeight: FontWeight.w800,
                                      fontSize: 15,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 18),
                        ScaleTransition(
                          scale: isActive
                              ? _pulse
                              : const AlwaysStoppedAnimation(1),
                          child: Container(
                            width: 88,
                            height: 88,
                            decoration: BoxDecoration(
                              color: Colors.white,
                              shape: BoxShape.circle,
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: .22),
                                  blurRadius: 18,
                                  offset: const Offset(0, 8),
                                ),
                              ],
                            ),
                            child: Icon(
                              isError
                                  ? _errorIcon(_errorKind)
                                  : isSpeaking
                                  ? Icons.volume_up_rounded
                                  : isBusy
                                  ? Icons.sync_rounded
                                  : Icons.mic_rounded,
                              color: isError
                                  ? Colors.red.shade700
                                  : isListening
                                  ? const Color(0xFF195C20)
                                  : const Color(0xFF145DA0),
                              size: 40,
                            ),
                          ),
                        ),
                        const SizedBox(height: 14),
                        Text(
                          _detail,
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                            height: 1.35,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (isError) ...[
                    const SizedBox(height: 14),
                    _errorActions(),
                  ],
                  if (_state == RiderVoiceState.stopped) ...[
                    const SizedBox(height: 14),
                    SizedBox(
                      height: 54,
                      child: FilledButton.icon(
                        onPressed: () {
                          setState(() {
                            _errorKind = null;
                            _state = RiderVoiceState.connecting;
                            _detail = 'Starting a fresh voice session…';
                          });
                          unawaited(_voice.start());
                        },
                        icon: const Icon(Icons.refresh),
                        label: const Text(
                          'Start again',
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ),
                  ],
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
                          size: 22,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            'Ask for assigned streets, pending requests, or mark a street collected in Kannada, Hindi, or English.',
                            style: Theme.of(
                              context,
                            ).textTheme.bodySmall?.copyWith(height: 1.35),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (_confirmation != null) ...[
                    const SizedBox(height: 14),
                    _confirmationCard(scheme),
                  ],
                  if (_transcript.isNotEmpty) ...[
                    const SizedBox(height: 18),
                    Text(
                      'Conversation',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 8),
                    for (final line in _transcript)
                      _transcriptBubble(line, scheme),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 8, 18, 16),
              child: Row(
                children: [
                  Expanded(
                    child: SizedBox(
                      height: 56,
                      child: FilledButton.tonalIcon(
                        onPressed: _end,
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
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _errorActions() {
    if (_errorKind == RiderVoiceErrorKind.permissionPermanentlyDenied) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            height: 54,
            child: FilledButton.icon(
              onPressed: openAppSettings,
              icon: const Icon(Icons.settings_outlined),
              label: const Text(
                'Open app settings',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
              ),
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            height: 52,
            child: OutlinedButton.icon(
              onPressed: _retrySession,
              icon: const Icon(Icons.refresh),
              label: const Text('Try again'),
            ),
          ),
        ],
      );
    }
    if (_errorKind == RiderVoiceErrorKind.expiredSession) {
      return SizedBox(
        height: 54,
        child: FilledButton.icon(
          onPressed: _signInAgain,
          icon: const Icon(Icons.login_rounded),
          label: const Text(
            'Sign in again',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
          ),
        ),
      );
    }
    return SizedBox(
      height: 54,
      child: FilledButton.icon(
        onPressed: _retrySession,
        icon: const Icon(Icons.refresh),
        label: const Text(
          'Try again',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
        ),
      ),
    );
  }

  void _retrySession() {
    setState(() {
      _errorKind = null;
      _state = RiderVoiceState.connecting;
      _detail = 'Reconnecting voice assistant…';
    });
    unawaited(_voice.start());
  }

  Widget _confirmationCard(ColorScheme scheme) {
    final confirmation = _confirmation!;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final cardBg = isDark ? const Color(0xFF17222D) : const Color(0xFFF3F7FC);
    final summaryBg = isDark ? const Color(0xFF0F171F) : Colors.white;
    final titleColor = isDark ? Colors.white : const Color(0xFF102030);
    final mutedColor = isDark
        ? const Color(0xFFB3C3D3)
        : const Color(0xFF4B5E71);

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
                  'Confirm action',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    color: titleColor,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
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
          const SizedBox(height: 8),
          Text(
            _voice.canConfirmBySpeech
                ? 'Spoken confirmation heard.'
                : 'Say “yes, confirm” after TrashBuddy reads this aloud, or tap below.',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: mutedColor,
              height: 1.35,
            ),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 52,
                  child: OutlinedButton(
                    onPressed: _submitting ? null : _cancelByTap,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: titleColor,
                      side: BorderSide(color: mutedColor.withValues(alpha: .55)),
                    ),
                    child: const Text(
                      'Cancel',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                flex: 2,
                child: SizedBox(
                  height: 52,
                  child: FilledButton.icon(
                    onPressed: _submitting ? null : _confirmByTap,
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF145DA0),
                      foregroundColor: Colors.white,
                    ),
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
                      _submitting ? 'Saving…' : 'Confirm',
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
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
              : scheme.primary.withValues(alpha: .12),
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

  String _errorHeading(RiderVoiceErrorKind? kind) => switch (kind) {
    RiderVoiceErrorKind.permissionDenied ||
    RiderVoiceErrorKind.permissionPermanentlyDenied => 'Microphone needed',
    RiderVoiceErrorKind.offline => 'You appear offline',
    RiderVoiceErrorKind.timeout => 'Connection timed out',
    RiderVoiceErrorKind.expiredSession => 'Session expired',
    RiderVoiceErrorKind.backendError || null => 'Voice unavailable',
  };

  IconData _errorIcon(RiderVoiceErrorKind? kind) => switch (kind) {
    RiderVoiceErrorKind.permissionDenied ||
    RiderVoiceErrorKind.permissionPermanentlyDenied => Icons.mic_off_rounded,
    RiderVoiceErrorKind.offline => Icons.wifi_off_rounded,
    RiderVoiceErrorKind.timeout => Icons.timer_off_outlined,
    RiderVoiceErrorKind.expiredSession => Icons.lock_clock_outlined,
    RiderVoiceErrorKind.backendError || null => Icons.error_outline_rounded,
  };
}

class _TranscriptLine {
  _TranscriptLine(this.speaker, this.text, {this.finalized = false});
  final String speaker;
  String text;
  bool finalized;
}
