const test = require('node:test');
const assert = require('node:assert/strict');
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-only';

const firebase = require('../src/config/firebase');
const store = require('../src/services/userStore');
const ai = require('../src/services/aiPilotService');
const notificationService = require('../src/services/notificationService');
const mobileRoutes = require('../src/routes/mobileRoutes');

function invokeMobileRoute(method, path, { identity, query = {}, body = {} }) {
  const layer = mobileRoutes.stack.find(
    (item) => item.route?.path === path && item.route.methods[method],
  );
  assert.ok(layer, `Expected route ${method.toUpperCase()} ${path}`);
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ status: this.statusCode, body: payload });
      },
    };
    const handlers = layer.route.stack.map((s) => s.handle);
    let idx = 0;
    const next = (err) => {
      if (err) return reject(err);
      const fn = handlers[idx++];
      if (!fn) return;
      Promise.resolve(fn({ identity, query, body, params: {} }, res, next)).catch(reject);
    };
    next();
  });
}

test('GET /notifications returns scoped notification center and 404 without profile', async () => {
  const origGetByAuth = store.getByAuth;
  const origCenter = ai.residentNotificationCenter;
  try {
    store.getByAuth = async () => null;
    const missing = await invokeMobileRoute('get', '/notifications', {
      identity: { user: { id: 'auth-no-profile' } },
    });
    assert.equal(missing.status, 404);

    let receivedResident;
    store.getByAuth = async (uid) => ({ id: `resident-for-${uid}`, street: 'ST Palya' });
    ai.residentNotificationCenter = async (resident) => {
      receivedResident = resident;
      return {
        status: { assigned: true, collectedToday: true },
        notifications: [{ id: 'delivery:1', type: 'waste_admin_broadcast', title: 'Delay notice' }],
      };
    };

    const ok = await invokeMobileRoute('get', '/notifications', {
      identity: { user: { id: 'auth-123' } },
    });
    assert.equal(ok.status, 200);
    assert.equal(receivedResident.id, 'resident-for-auth-123');
    assert.equal(ok.body.data.notifications.length, 1);
    assert.equal(ok.body.data.status.collectedToday, true);
  } finally {
    store.getByAuth = origGetByAuth;
    ai.residentNotificationCenter = origCenter;
  }
});

test('sendResidentPushAlert records accepted admin broadcast & no_device deliveries', async () => {
  const origEligible = notificationService.eligible.bind(notificationService);
  const origRecordDelivery = notificationService.recordDelivery.bind(notificationService);
  const origMessagingDesc = Object.getOwnPropertyDescriptor(firebase, 'messaging');
  const recorded = [];

  notificationService.recordDelivery = async (residentId, driverId, channel, result) => {
    recorded.push({ residentId, driverId, channel, result });
  };
  Object.defineProperty(firebase, 'messaging', {
    configurable: true,
    value: () => ({
      send: async () => 'fcm-msg-1',
    }),
  });

  try {
    notificationService.eligible = async () => ({
      current: { id: 'res-1', street: 'ST Palya', communicationsEnabled: true },
      sessions: [{ push_enabled: true, fcm_token: 'tok-mobile-1' }],
      webPush: [],
    });

    const sentOut = await notificationService.sendResidentPushAlert(
      { id: 'res-1', street: 'ST Palya' },
      {
        type: 'waste_route_issue',
        title: 'Pickup delayed',
        body: 'Truck delayed by 30 minutes',
        streetName: 'ST Palya',
        reason: 'Truck delayed by 30 minutes',
        driverId: 'admin-broadcast',
      },
    );
    assert.deepEqual(sentOut, { sent: true, count: 1 });
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].channel, 'waste_admin_broadcast');
    assert.equal(recorded[0].result.status, 'accepted');
    assert.equal(recorded[0].result.response.title, 'Pickup delayed');
    assert.equal(recorded[0].result.response.deliveredCount, 1);

    notificationService.eligible = async () => ({
      current: { id: 'res-2', street: 'BTM Layout', communicationsEnabled: true },
      sessions: [],
      webPush: [],
    });

    const noDeviceOut = await notificationService.sendResidentPushAlert(
      { id: 'res-2', street: 'BTM Layout' },
      {
        type: 'waste_collection_completed',
        title: 'Waste collected on BTM Layout',
        body: 'Completed cleanly',
        streetName: 'BTM Layout',
        driverId: 'rider-9',
      },
    );
    assert.deepEqual(noDeviceOut, { sent: false, count: 0 });
    assert.equal(recorded.length, 2);
    assert.equal(recorded[1].channel, 'waste_collection_completed');
    assert.equal(recorded[1].result.status, 'no_device');
  } finally {
    notificationService.eligible = origEligible;
    notificationService.recordDelivery = origRecordDelivery;
    if (origMessagingDesc) Object.defineProperty(firebase, 'messaging', origMessagingDesc);
    else delete firebase.messaging;
  }
});

test('residentNotificationCenter merges deliveries, street collection events, and ticket updates', async () => {
  const client = store.db();
  const origFrom = client.from;
  const nowIso = new Date().toISOString();
  const olderIso = new Date(Date.now() - 2 * 3600_000).toISOString();

  client.from = (table) => {
    const state = { filters: {} };
    const chain = {
      select() { return this; },
      eq(col, val) { state.filters[col] = val; return this; },
      gte() { return this; },
      order() { return this; },
      range() { return this; },
      limit() { return this; },
      async maybeSingle() {
        if (table === 'app_resident_rider_assignments') {
          return {
            data: {
              rider_id: 'rider-7',
              app_riders: { id: 'rider-7', name: 'Raju', vehicle_number: 'KA01AB1234' },
            },
            error: null,
          };
        }
        if (table === 'app_rider_locations') {
          return {
            data: {
              rider_id: 'rider-7',
              received_at: nowIso,
              state: { latitude: 12.9716, longitude: 77.5946, speed: 4.0 },
            },
            error: null,
          };
        }
        return { data: null, error: null };
      },
      then(resolve, reject) {
        let data = [];
        if (table === 'app_rider_streets') {
          data = [{ id: 'st-1', street_name: 'ST Palya', locality: 'BTM', active: true }];
        } else if (table === 'app_collection_events') {
          data = [
            // Same timestamp/type as delivery below -> should deduplicate
            { id: 'ev-dup', street_id: 'st-1', status: 'completed', note: 'Done', created_at: nowIso },
            // Distinct earlier issue -> should appear as collection_event
            { id: 'ev-old', street_id: 'st-1', status: 'issue', note: 'Road blocked earlier', created_at: olderIso },
          ];
        } else if (table === 'app_notification_deliveries') {
          data = [
            {
              id: 101,
              resident_id: 'res-10',
              rider_id: 'rider-7',
              channel: 'waste_collection_completed',
              status: 'accepted',
              detail: {
                type: 'waste_collection_completed',
                title: 'Waste collected on ST Palya',
                body: 'Collected by KA01AB1234',
                street: 'ST Palya',
                timestamp: nowIso,
              },
              created_at: nowIso,
            },
            {
              id: 100,
              resident_id: 'res-10',
              rider_id: 'rider-7',
              channel: 'push',
              status: 'accepted',
              detail: { messageId: 'fcm-proximity-1' },
              created_at: olderIso,
            },
          ];
        } else if (table === 'app_service_requests') {
          data = [
            {
              id: 'req-55',
              category: 'MISSED_COLLECTION',
              status: 'resolved',
              description: 'Missed yesterday',
              street_name: 'ST Palya',
              locality: 'BTM',
              resolution_note: 'Picked up this morning',
              created_at: olderIso,
              updated_at: nowIso,
            },
          ];
        }
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return chain;
  };

  try {
    const out = await ai.residentNotificationCenter({
      id: 'res-10',
      street: 'ST Palya',
      locality: 'BTM',
      latitude: 12.9716,
      longitude: 77.5946,
    });
    assert.equal(out.status.assigned, true);
    assert.equal(out.status.vehicleNumber, 'KA01AB1234');
    assert.equal(out.status.collectedToday, true);
    assert.equal(out.status.activeRequestsCount, 0);

    const ids = out.notifications.map((n) => n.id);
    assert.ok(ids.includes('delivery:101'));
    assert.ok(ids.includes('delivery:100'));
    assert.ok(ids.includes('collection:ev-old'));
    assert.ok(!ids.includes('collection:ev-dup'), 'Duplicate collection event within 3m of delivery should be omitted');
    assert.ok(ids.includes('request:req-55'));

    const proximity = out.notifications.find((n) => n.id === 'delivery:100');
    assert.equal(proximity.type, 'waste_collection_street_alert');
    assert.equal(proximity.title, 'Waste collection vehicle nearby');
  } finally {
    client.from = origFrom;
  }
});
