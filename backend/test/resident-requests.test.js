const test = require('node:test');
const assert = require('node:assert/strict');
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-only';
const store = require('../src/services/userStore');
const ai = require('../src/services/aiPilotService');
const router = require('../src/routes/aiRoutes');

function invoke(method, path, { identity, query = {} }) {
  const layer = router.stack.find(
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
    layer.route.stack.at(-1).handle({ identity, query, params: {}, body: {} }, res, reject);
  });
}

test('GET /resident/requests returns requests scoped only to authenticated resident', async () => {
  const origGetByAuth = store.getByAuth;
  const origResidentRequests = ai.residentRequests;
  let authLookupId;
  let scopedResidentId;

  store.getByAuth = async (authUserId) => {
    authLookupId = authUserId;
    return { id: 'resident-own-123' };
  };
  ai.residentRequests = async (residentId) => {
    scopedResidentId = residentId;
    return [
      {
        id: 'req-1',
        category: 'MISSED_COLLECTION',
        status: 'open',
        description: 'Auto did not arrive today',
        street_name: '12th Main',
        locality: 'Indiranagar',
        created_at: '2026-12-05T10:00:00.000Z',
        updated_at: '2026-12-05T10:00:00.000Z',
        resolved_at: null,
        resolution_note: null,
      },
    ];
  };

  try {
    const response = await invoke('get', '/resident/requests', {
      identity: { user: { id: 'auth-user-123' } },
      query: { residentId: 'other-resident-999' },
    });
    assert.equal(response.status, 200);
    assert.equal(authLookupId, 'auth-user-123');
    assert.equal(scopedResidentId, 'resident-own-123');
    assert.equal(response.body.data.length, 1);
    assert.equal(response.body.data[0].id, 'req-1');
  } finally {
    store.getByAuth = origGetByAuth;
    ai.residentRequests = origResidentRequests;
  }
});

test('GET /resident/requests returns 404 when resident profile is incomplete', async () => {
  const origGetByAuth = store.getByAuth;
  store.getByAuth = async () => null;
  try {
    const response = await invoke('get', '/resident/requests', {
      identity: { user: { id: 'auth-user-no-profile' } },
    });
    assert.equal(response.status, 404);
    assert.match(response.body.message, /Complete your resident profile/);
  } finally {
    store.getByAuth = origGetByAuth;
  }
});

test('POST /resident/requests creates typed general issue ticket (e.g. pothole / civic issue)', async () => {
  const origGetByAuth = store.getByAuth;
  const origCreateRequest = ai.createRequest;
  let capturedInput;

  store.getByAuth = async () => ({
    id: 'resident-own-123',
    street: '2nd Cross',
    locality: 'SG Palya',
    latitude: null,
    longitude: null,
  });
  ai.createRequest = async (_resident, input) => {
    capturedInput = input;
    return {
      id: 'req-typed-1',
      category: 'ROUTE_ISSUE',
      status: 'open',
      description: input.description,
      street_name: '2nd Cross',
      locality: 'SG Palya',
      created_at: '2026-12-06T15:30:00.000Z',
    };
  };

  try {
    const layer = router.stack.find(
      (item) => item.route?.path === '/resident/requests' && item.route.methods.post,
    );
    assert.ok(layer, 'Expected route POST /resident/requests');
    const response = await new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(body) { resolve({ status: this.statusCode, body }); },
      };
      layer.route.stack.at(-1).handle({
        identity: { user: { id: 'auth-user-123' } },
        body: { category: 'POTHOLE', description: 'Broken pothole blocking the lane near gate 2' },
        params: {},
        query: {},
      }, res, reject);
    });
    assert.equal(response.status, 201);
    assert.equal(capturedInput.category, 'POTHOLE');
    assert.match(capturedInput.description, /Broken pothole/);
    assert.equal(response.body.data.id, 'req-typed-1');
  } finally {
    store.getByAuth = origGetByAuth;
    ai.createRequest = origCreateRequest;
  }
});

test('runTool prepareServiceRequestReport prepares general civic/pothole reports for confirmation', async () => {
  const client = ai.__testDb || require('../src/services/userStore').db();
  const origFrom = client.from;
  let insertedConfirmation;
  client.from = (table) => ({
    select() { return this; },
    eq() { return this; },
    insert(payload) {
      if (table === 'app_ai_confirmations') insertedConfirmation = payload;
      return this;
    },
    async maybeSingle() {
      if (table === 'app_residents') {
        return { data: { id: 'resident-1', street: '2nd Cross', locality: 'SG Palya' }, error: null };
      }
      return { data: null, error: null };
    },
    async single() {
      return {
        data: {
          id: '55555555-5555-4555-8555-555555555555',
          summary: insertedConfirmation.summary,
          expires_at: insertedConfirmation.expires_at,
        },
        error: null,
      };
    },
  });

  try {
    const out = await ai.runTool(
      { user: { id: 'user-1' } },
      'resident',
      null,
      'prepareServiceRequestReport',
      { category: 'POTHOLE', description: 'Large pothole outside apartment gate' },
    );
    assert.equal(out.requiresConfirmation, true);
    assert.equal(out.category, 'ROUTE_ISSUE');
    assert.equal(insertedConfirmation.payload.category, 'ROUTE_ISSUE');
    assert.match(out.confirmation.summary, /Route \/ road issue report:/);
  } finally {
    client.from = origFrom;
  }
});
