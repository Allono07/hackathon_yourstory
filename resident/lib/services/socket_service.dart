import 'dart:async';
import 'package:socket_io_client/socket_io_client.dart' as io;
import 'api_service.dart';

class SocketService {
  io.Socket? _socket;
  StreamSubscription<String?>? _auth;
  final states = StreamController<List<Map<String, dynamic>>>.broadcast();
  final status = StreamController<String>.broadcast();
  final Map<String, Map<String, dynamic>> _riders = {};
  bool _disposed = false;
  Future<void> connect() async {
    try {
      final token = await ApiService.accessToken();
      if (_disposed) return;
      _socket?.dispose();
      _socket = io.io(
        ApiService.baseUrl,
        io.OptionBuilder()
            .setTransports(['websocket'])
            .disableAutoConnect()
            .enableForceNew()
            .setAuth({'token': token})
            .build(),
      );
      _socket!.onConnect((_) {
        status.add('Live updates connected');
      });
      _socket!.onDisconnect((_) {
        if (!_disposed) {
          _riders.clear();
          states.add([]);
          status.add('Reconnecting to live updates…');
        }
      });
      _socket!.onConnectError((_) {
        if (!_disposed) status.add('Unable to connect. Tap refresh to retry.');
      });
      _socket!.on('driverState', (data) {
        if (data is List) {
          _riders.clear();
          for (final r in data) {
            _update(r, emit: false);
          }
          _emit();
        } else {
          _update(data);
        }
      });
      _socket!.on('locationUpdate', (data) => _update(data));
      _socket!.on('driverOffline', (data) {
        if (data is Map) {
          _riders.remove(data['driverId'].toString());
          _emit();
        }
      });
      _socket!.on(
        'trackingError',
        (_) => status.add('Tracking is temporarily unavailable.'),
      );
      _socket!.connect();
      _auth ??= ApiService.authChanges.listen((userId) {
        if (userId == null) {
          _socket?.disconnect();
        } else {
          connect();
        }
      });
    } catch (_) {
      if (!_disposed) status.add('Please sign in again to view live vehicles.');
    }
  }

  void _update(dynamic data, {bool emit = true}) {
    if (data is! Map || data['driverId'] == null) return;
    final r = Map<String, dynamic>.from(data);
    final id = r['driverId'].toString();
    if (r['status'] != 'active') {
      _riders.remove(id);
    } else if (r['latitude'] is num && r['longitude'] is num) {
      _riders[id] = r;
    }
    if (emit) _emit();
  }

  void _emit() {
    if (!_disposed) states.add(_riders.values.toList());
  }

  void dispose() {
    _disposed = true;
    _auth?.cancel();
    _socket?.dispose();
    states.close();
    status.close();
  }
}
