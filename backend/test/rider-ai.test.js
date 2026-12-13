const test = require('node:test');
const assert = require('node:assert/strict');
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-only';

const { db } = require('../src/services/userStore');
const ai = require('../src/services/aiPilotService');
const aiRoutes = require('../src/routes/aiRoutes');
const { requireRider } = require('../src/middleware/mobileAuth');

function invokeRoute(method, path, req) {
  const layer = aiRoutes.stack.find(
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
      json(body) {
        resolve({ status: this.statusCode, body });
      },
    };
    const handlers = layer.route.stack.map((s) => s.handle);
    let index = 0;
    const next = (err) => {
      if (err) return reject(err);
      const fn = handlers[index++];
      if (!fn) return;
      Promise.resolve(fn(req, res, next)).catch(reject);
    };
    next();
  });
}

test('buildSetupForRole configures rider identity, transcriptions, and rider-only tools', () => {
  const setup = aiRoutes.buildSetupForRole('gemini-live-test', 'rider');
  assert.equal(setup.model, 'models/gemini-live-test');
  assert.deepEqual(setup.generationConfig, { responseModalities: ['AUDIO'] });
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.outputAudioTranscription, {});
  const text = setup.systemInstruction.parts[0].text;
  assert.match(text, /TrashBuddy, your Bengaluru collection rider assistant/);
  assert.match(text, /not an official BBMP representative/);
  assert.match(text, /never treat GPS as proof/);
  const toolNames = setup.tools[0].functionDeclarations.map((t) => t.name);
  assert.deepEqual(toolNames, [
    'getAssignedRoute',
    'getPendingRequests',
    'prepareCollectionStatusUpdate',
    'prepareServiceRequestStatusUpdate',
    'prepareRouteIssue',
    'confirmPreparedAction',
    'cancelPreparedAction',
  ]);
});

test('buildSetupForRole preserves resident-only tools for resident sessions', () => {
  const setup = aiRoutes.buildSetupForRole('gemini-live-test', 'resident');
  const toolNames = setup.tools[0].functionDeclarations.map((t) => t.name);
  assert.deepEqual(toolNames, [
    'getVehicleStatus',
    'getPredictedArrival',
    'prepareMissedCollectionReport',
    'prepareServiceRequestReport',
    'requestPhotoCapture',
    'confirmPreparedAction',
    'cancelPreparedAction',
  ]);
  const prompt = setup.systemInstruction.parts[0].text;
  assert.match(prompt, /potholes|roadblocks|prepareServiceRequestReport/);
  assert.match(prompt, /requestPhotoCapture/);
});

test('requireRider handles GET requests with undefined req.body', async () => {
  const client = db();
  const origFrom = client.from;
  client.from = () => ({
    select() { return this; },
    eq() { return this; },
    async maybeSingle() {
      return {
        data: { id: 'rider-1', phone_number: '+919876543210', auth_user_id: 'user-1', enabled: true },
        error: null,
      };
    },
  });
  try {
    const req = {
      identity: { user: { id: 'user-1', phone: '919876543210' } },
      body: undefined,
    };
    let calledNext = false;
    const res = { status() { return this; }, json() {} };
    await requireRider(req, res, (err) => {
      assert.ifError(err);
      calledNext = true;
    });
    assert.equal(calledNext, true);
    assert.equal(req.rider.id, 'rider-1');
    assert.equal(req.body.driverId, 'rider-1');
  } finally {
    client.from = origFrom;
  }
});

test('rider tools route enforces rider-only tool allowlist', async () => {
  const client = db();
  const origFrom = client.from;
  client.from = () => ({
    select() { return this; },
    eq() { return this; },
    async maybeSingle() {
      return {
        data: { id: 'rider-1', phone_number: '+919876543210', auth_user_id: 'user-1', enabled: true },
        error: null,
      };
    },
  });
  try {
    const res = await invokeRoute('post', '/rider/tools/:name', {
      identity: { user: { id: 'user-1', phone: '919876543210' } },
      params: { name: 'getVehicleStatus' },
      body: { arguments: {} },
    });
    assert.equal(res.status, 403);
    assert.match(res.body.message, /not allowed/);
  } finally {
    client.from = origFrom;
  }
});

test('confirm rejects invalid UUID and cross-rider confirmation IDs', async () => {
  await assert.rejects(
    () => ai.confirm({ user: { id: 'user-1' } }, 'not-a-uuid', 'rider', 'rider-1'),
    (err) => err.statusCode === 400,
  );

  const client = db();
  const origFrom = client.from;
  client.from = () => ({
    select() { return this; },
    eq() { return this; },
    is() { return this; },
    gt() { return this; },
    async maybeSingle() {
      return {
        data: {
          id: '11111111-1111-4111-8111-111111111111',
          role: 'rider',
          operation: 'complete_street',
          payload: { riderId: 'rider-other', streetId: 'street-1', note: '' },
        },
        error: null,
      };
    },
  });
  try {
    await assert.rejects(
      () => ai.confirm({ user: { id: 'user-1' } }, '11111111-1111-4111-8111-111111111111', 'rider', 'rider-1'),
      (err) => err.statusCode === 403,
    );
  } finally {
    client.from = origFrom;
  }
});

test('rider getAssignedRoute and getPendingRequests tools return Struct-compatible objects', async () => {
  const client = db();
  const origFrom = client.from;
  client.from = (table) => ({
    select() { return this; },
    eq() { return this; },
    in() { return this; },
    limit: async () => ({ data: [], error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
    order() {
      if (table === 'app_rider_streets') {
        return Promise.resolve({
          data: [{ id: 'street-1', street_name: '12th Main', locality: 'Indiranagar', active: true }],
          error: null,
        });
      }
      return this;
    },
  });
  try {
    const routeData = await ai.runTool({ user: { id: 'user-1' } }, 'rider', 'rider-1', 'getAssignedRoute', {});
    assert.equal(Array.isArray(routeData), false);
    assert.equal(routeData.count, 1);
    assert.equal(routeData.streets.length, 1);

    const requestData = await ai.runTool({ user: { id: 'user-1' } }, 'rider', 'rider-1', 'getPendingRequests', {});
    assert.equal(Array.isArray(requestData), false);
    assert.equal(requestData.count, 0);
    assert.deepEqual(requestData.requests, []);
  } finally {
    client.from = origFrom;
  }
});

test('rider can mark assigned service request in_progress or resolved and cannot touch other riders requests', async () => {
  const client = db();
  const origFrom = client.from;
  let storedRequest = {
    id: '22222222-2222-4222-8222-222222222222',
    assigned_rider_id: 'rider-1',
    category: 'MISSED_COLLECTION',
    status: 'open',
    description: 'Missed dry waste pickup',
    street_name: '12th Main',
    locality: 'SG Palya',
    resolution_note: null,
  };
  let lastUpdate = null;

  client.from = () => ({
    select() { return this; },
    eq() { return this; },
    in() { return this; },
    update(patch) { lastUpdate = patch; return this; },
    async maybeSingle() {
      if (lastUpdate) {
        const updated = { ...storedRequest, ...lastUpdate };
        lastUpdate = null;
        return { data: updated, error: null };
      }
      return { data: storedRequest, error: null };
    },
  });

  try {
    // Disallowed status for rider
    await assert.rejects(
      () => ai.updateRiderRequestStatus('rider-1', { requestId: storedRequest.id, status: 'rejected' }),
      (err) => err.statusCode === 400,
    );

    // Cross-rider modification rejected
    await assert.rejects(
      () => ai.updateRiderRequestStatus('rider-other', { requestId: storedRequest.id, status: 'resolved' }),
      (err) => err.statusCode === 403,
    );

    // Mark in_progress
    const inProgress = await ai.updateRiderRequestStatus('rider-1', {
      requestId: storedRequest.id,
      status: 'in_progress',
      note: 'On the way now',
    });
    assert.equal(inProgress.status, 'in_progress');
    assert.equal(inProgress.resolution_note, 'On the way now');
    assert.equal(inProgress.resolved_at, undefined);

    // Mark resolved sets resolved_at
    const resolved = await ai.updateRiderRequestStatus('rider-1', {
      requestId: storedRequest.id,
      status: 'resolved',
      note: 'Collected today',
    });
    assert.equal(resolved.status, 'resolved');
    assert.ok(resolved.resolved_at);

    // Closed request rejected with 409
    storedRequest = { ...storedRequest, status: 'resolved' };
    await assert.rejects(
      () => ai.updateRiderRequestStatus('rider-1', { requestId: storedRequest.id, status: 'in_progress' }),
      (err) => err.statusCode === 409,
    );
  } finally {
    client.from = origFrom;
  }
});

test('pendingRequests sorts closest-first and findNearbyPromptCandidate flags requests within 60m', async () => {
  const client = db();
  const origFrom = client.from;
  client.from = (table) => ({
    select() { return this; },
    eq() { return this; },
    in() { return this; },
    order() { return this; },
    async limit() {
      if (table === 'app_service_requests') {
        return {
          data: [
            {
              id: 'far-req',
              category: 'MISSED_COLLECTION',
              status: 'open',
              description: 'Far street pickup',
              street_name: 'Outer Ring',
              locality: 'HSR',
              latitude: 12.9850,
              longitude: 77.6150,
              created_at: '2026-12-06T03:00:00.000Z',
            },
            {
              id: 'near-req',
              category: 'OVERFLOWING_BIN',
              status: 'open',
              description: 'Bin outside gate',
              street_name: 'Church Street',
              locality: 'CBD',
              latitude: 12.97562,
              longitude: 77.60562,
              created_at: '2026-12-06T03:15:00.000Z',
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    },
    async maybeSingle() {
      if (table === 'app_rider_locations') {
        return { data: { state: { latitude: 12.9756, longitude: 77.6056, status: 'active' } }, error: null };
      }
      return { data: null, error: null };
    },
  });

  try {
    const sorted = await ai.pendingRequests('rider-1');
    assert.equal(sorted.length, 2);
    assert.equal(sorted[0].id, 'near-req');
    assert.equal(sorted[0].nearbyPromptCandidate, true);
    assert.equal(sorted[1].id, 'far-req');
    assert.equal(sorted[1].nearbyPromptCandidate, false);

    const dwell = await ai.findNearbyPromptCandidate('rider-1', { latitude: 12.9756, longitude: 77.6056 });
    assert.equal(dwell.candidate?.id, 'near-req');
  } finally {
    client.from = origFrom;
  }
});

test('prepareRouteIssue prepares confirmation and confirm records issue collection event', async () => {
  const client = db();
  const origFrom = client.from;
  let insertedEvent = null;
  let savedConfirmation = null;

  client.from = (table) => ({
    select() { return this; },
    eq() { return this; },
    is() { return this; },
    gt() { return this; },
    insert(payload) {
      if (table === 'app_ai_confirmations') {
        savedConfirmation = {
          id: '33333333-3333-4333-8333-333333333333',
          auth_user_id: payload.auth_user_id,
          role: payload.role,
          operation: payload.operation,
          payload: payload.payload,
          summary: payload.summary,
        };
        return this;
      }
      if (table === 'app_collection_events') {
        insertedEvent = payload;
        return this;
      }
      return this;
    },
    update() { return this; },
    async single() {
      if (table === 'app_ai_confirmations') return { data: savedConfirmation, error: null };
      if (table === 'app_collection_events') return { data: { id: 'evt-1', ...insertedEvent }, error: null };
      return { data: null, error: null };
    },
    async maybeSingle() {
      if (table === 'app_rider_streets') {
        return { data: { id: 'street-9', street_name: 'Church Street', locality: 'CBD', active: true }, error: null };
      }
      if (table === 'app_ai_confirmations') {
        return { data: savedConfirmation, error: null };
      }
      return { data: null, error: null };
    },
    async order() {
      if (table === 'app_rider_streets') {
        return { data: [{ id: 'street-9', street_name: 'Church Street', locality: 'CBD', active: true }], error: null };
      }
      return { data: [], error: null };
    },
    then(resolve) {
      if (table === 'app_resident_rider_assignments') {
        return Promise.resolve({ data: [], error: null }).then(resolve);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  });

  try {
    const prepared = await ai.runTool(
      { user: { id: 'rider-user-1' } },
      'rider',
      'rider-1',
      'prepareRouteIssue',
      { streetId: 'street-9', reason: 'Metro roadwork barricade' },
    );
    assert.equal(prepared.requiresConfirmation, true);
    assert.match(prepared.confirmation.summary, /Skip Church Street/);

    const committed = await ai.confirm(
      { user: { id: 'rider-user-1' } },
      prepared.confirmation.id,
      'rider',
      'rider-1',
    );
    assert.equal(committed.recorded, true);
    assert.equal(insertedEvent.status, 'issue');
    assert.equal(insertedEvent.note, 'Metro roadwork barricade');

    // Normalized Indian street matching (e.g. "2nd cross, bharathilayout Sg palya")
    const assignedStreets = [
      { id: 'st-2nd', street_name: '2nd Cross, Bharathi Layout', locality: 'SG Palya' },
      { id: 'st-1st', street_name: '1st Cross, Bharathi Layout', locality: 'SG Palya' },
    ];
    const resolved = ai.resolveAssignedStreet(assignedStreets, { streetName: '2nd cross, bharathilayout Sg palya' });
    assert.equal(resolved?.id, 'st-2nd');
    assert.equal(
      ai.residentMatchesStreet(
        { street: '2nd Cross', lane: 'Bharathi Layout', locality: 'SG Palya', address: '12, 2nd Cross' },
        assignedStreets[0],
      ),
      true,
    );
    assert.equal(
      ai.residentMatchesStreet(
        { street: '1st Cross', lane: 'Bharathi Layout', locality: 'SG Palya', address: '4, 1st Cross' },
        assignedStreets[0],
      ),
      false,
    );
  } finally {
    client.from = origFrom;
  }
});

test('residentPredictedArrival computes historical window and live speed ETA', async () => {
  const client = db();
  const origFrom = client.from;
  client.from = (table) => ({
    select() { return this; },
    eq() { return this; },
    order() { return this; },
    async limit() {
      if (table === 'app_collection_events') {
        return {
          data: [
            { created_at: '2026-12-05T03:00:00.000Z', status: 'completed', app_rider_streets: { street_name: 'Church Street' } }, // 8:30 AM IST
            { created_at: '2026-12-04T02:45:00.000Z', status: 'completed', app_rider_streets: { street_name: 'Church Street' } }, // 8:15 AM IST
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    },
    async maybeSingle() {
      if (table === 'app_resident_rider_assignments') {
        return { data: { rider_id: 'rider-1', app_riders: { id: 'rider-1', name: 'Ravi', vehicle_number: 'KA-01-1234' } }, error: null };
      }
      if (table === 'app_rider_locations') {
        return {
          data: {
            received_at: new Date().toISOString(),
            state: { latitude: 12.9800, longitude: 77.6056, speed: 5, heading: 180, status: 'active' },
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  });

  try {
    const eta = await ai.residentPredictedArrival({
      id: 'res-1',
      latitude: 12.9756,
      longitude: 77.6056,
      street: 'Church Street',
      locality: 'Shanthala Nagar',
    });
    assert.equal(eta.assigned, true);
    assert.equal(eta.fresh, true);
    assert.equal(eta.speedKmh, 18);
    assert.ok(eta.estimatedMinutes >= 1);
    assert.equal(eta.historicalWindow.sampleCount, 2);
    assert.equal(eta.historicalWindow.scope, 'street');
    assert.equal(eta.historicalWindow.label, '8:15 AM – 8:30 AM');
  } finally {
    client.from = origFrom;
  }
});

test('photoTriageService validates photo, parses Gemini response, persists via storage, and detects 100m duplicates', async () => {
  const photoTriage = require('../src/services/photoTriageService');
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const parsed = photoTriage.parsePhotoPayload(`data:image/png;base64,${tinyPngBase64}`, '');
  assert.equal(parsed.mimeType, 'image/png');
  assert.equal(parsed.ext, 'png');

  process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-key';
  const analysis = await photoTriage.analyzeIssuePhoto({
    imageBase64: tinyPngBase64,
    mimeType: 'image/png',
    streetName: 'Church Street',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          candidates: [{
            content: {
              parts: [{ text: JSON.stringify({ category: 'OVERFLOWING_BIN', severity: 'high', summary: 'Bin overflowing onto footpath.', landmarkHint: 'Blue pharmacy sign' }) }],
            },
          }],
        };
      },
    }),
  });
  assert.equal(analysis.category, 'OVERFLOWING_BIN');
  assert.equal(analysis.severity, 'high');
  assert.equal(analysis.landmarkHint, 'Blue pharmacy sign');

  const fakeStorageClient = {
    storage: {
      async getBucket() { return { data: { id: 'service-request-photos' }, error: null }; },
      from() {
        return {
          async upload(path) { return { data: { path }, error: null }; },
          async createSignedUrl(path) { return { data: { signedUrl: `https://storage.example/${path}?token=abc` }, error: null }; },
        };
      },
    },
  };
  const uploaded = await photoTriage.uploadServiceRequestPhoto({
    residentId: 'res-1',
    imageBase64: tinyPngBase64,
    mimeType: 'image/png',
    supabaseClient: fakeStorageClient,
  });
  assert.match(uploaded.photoPath, /^residents\/res-1\/.+\.png$/);
  assert.match(uploaded.photoUrl, /^https:\/\/storage\.example\//);

  const client = db();
  const origFrom = client.from;
  client.from = () => ({
    select() { return this; },
    in() { return this; },
    order() { return this; },
    async limit() {
      return {
        data: [
          {
            id: 'req-dup-near',
            category: 'OVERFLOWING_BIN',
            status: 'open',
            description: 'Overflowing bin near gate',
            street_name: 'Church Street',
            locality: 'CBD',
            latitude: 12.97562,
            longitude: 77.60562,
            created_at: '2026-12-06T03:00:00.000Z',
          },
          {
            id: 'req-far',
            category: 'OTHER',
            status: 'open',
            description: 'Far away issue',
            street_name: 'Far Street',
            locality: 'Other',
            latitude: 12.9900,
            longitude: 77.6200,
            created_at: '2026-12-06T03:00:00.000Z',
          },
        ],
        error: null,
      };
    },
  });
  try {
    const duplicates = await photoTriage.findNearbyDuplicateRequests({
      resident: { latitude: 12.9756, longitude: 77.6056 },
      radiusMeters: 100,
    });
    assert.equal(duplicates.length, 1);
    assert.equal(duplicates[0].id, 'req-dup-near');
  } finally {
    client.from = origFrom;
  }
});

test('recordCollection records completed event and notifies matching residents on that street', async () => {
  const client = db();
  const origFrom = client.from;
  const notificationService = require('../src/services/notificationService');
  const firebase = require('../src/config/firebase');
  const origEligible = notificationService.eligible;
  const origMessagingDesc = Object.getOwnPropertyDescriptor(firebase, 'messaging');
  let insertedEvent = null;
  const sentPushes = [];

  client.from = (table) => ({
    select() { return this; },
    eq() { return this; },
    insert(payload) {
      if (table === 'app_collection_events') insertedEvent = payload;
      return this;
    },
    async single() {
      if (table === 'app_collection_events') {
        return { data: { id: 'evt-complete-1', ...insertedEvent, created_at: '2026-12-12T04:00:00.000Z' }, error: null };
      }
      return { data: null, error: null };
    },
    async maybeSingle() {
      if (table === 'app_rider_streets') {
        return { data: { id: 'street-sg', street_name: 'SG Palya', locality: 'SG Palya', active: true }, error: null };
      }
      return { data: null, error: null };
    },
    then(resolve) {
      if (table === 'app_resident_rider_assignments') {
        return Promise.resolve({
          data: [
            {
              resident_id: 'res-sg',
              app_residents: {
                id: 'res-sg',
                name: 'Asha',
                street: '1st Cross',
                lane: '',
                locality: 'SG Palya',
                address: '1st Cross, SG Palya',
                phone_number: '+919900000001',
                communications_enabled: true,
                notification_preference: 'push',
                web_calls_enabled: false,
              },
            },
            {
              resident_id: 'res-other',
              app_residents: {
                id: 'res-other',
                name: 'Ravi',
                street: 'Church Street',
                lane: '',
                locality: 'CBD',
                address: 'Church Street',
                phone_number: '+919900000002',
                communications_enabled: true,
                notification_preference: 'push',
                web_calls_enabled: false,
              },
            },
          ],
          error: null,
        }).then(resolve);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  });

  notificationService.eligible = async (res) => ({
    current: res,
    sessions: [{ push_enabled: true, fcm_token: `tok-${res.id}` }],
    webPush: [],
  });
  Object.defineProperty(firebase, 'messaging', {
    configurable: true,
    value: () => ({
      async send(msg) {
        sentPushes.push(msg);
        return 'push-1';
      },
    }),
  });

  try {
    const out = await ai.recordCollection('rider-1', { streetId: 'street-sg', note: 'Morning pickup done' });
    assert.equal(out.id, 'evt-complete-1');
    assert.equal(out.status, 'completed');
    assert.equal(out.notifiedResidentsCount, 1);
    assert.equal(sentPushes.length, 1);
    assert.equal(sentPushes[0].token, 'tok-res-sg');
    assert.equal(sentPushes[0].data.type, 'waste_collection_completed');
    assert.match(sentPushes[0].notification.title, /SG Palya/);
    assert.match(sentPushes[0].notification.body, /Morning pickup done/);
  } finally {
    client.from = origFrom;
    notificationService.eligible = origEligible;
    if (origMessagingDesc) Object.defineProperty(firebase, 'messaging', origMessagingDesc);
    else delete firebase.messaging;
  }
});
