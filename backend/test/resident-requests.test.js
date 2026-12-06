const test = require('node:test');
const assert = require('node:assert/strict');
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
