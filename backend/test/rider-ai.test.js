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
    'confirmPreparedAction',
    'cancelPreparedAction',
  ]);
});

test('buildSetupForRole preserves resident-only tools for resident sessions', () => {
  const setup = aiRoutes.buildSetupForRole('gemini-live-test', 'resident');
  const toolNames = setup.tools[0].functionDeclarations.map((t) => t.name);
  assert.deepEqual(toolNames, [
    'getVehicleStatus',
    'prepareMissedCollectionReport',
    'confirmPreparedAction',
    'cancelPreparedAction',
  ]);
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
