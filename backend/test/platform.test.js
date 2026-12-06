const test = require("node:test");
const assert = require("node:assert/strict");
const store = require("../src/services/userStore");
const { authenticate } = require("../src/middleware/mobileAuth");
const { getSupabase } = require("../src/services/supabaseService");

test("phone canonicalization collapses Indian local and international forms", () => {
  assert.equal(store.phone("98765 43210"), "+919876543210");
  assert.equal(store.phone("+91 (98765) 43210"), "+919876543210");
  assert.throws(() => store.phone("123"));
});
test("profile payload rejects invalid coordinates and excludes privileged fields", () => {
  assert.throws(() => store.payload({ latitude: 91, longitude: 0 }));
  assert.throws(() => store.payload({ latitude: 0 }));
  assert.throws(() => store.payload({ latitude: "12", longitude: 77 }));
  assert.throws(() => store.payload({ communicationsEnabled: "false" }));
  assert.deepEqual(
    store.payload({
      name: " A ",
      auth_user_id: "attacker",
      fcmToken: "x",
      password: "x",
    }),
    { name: "A" },
  );
});
test("missing bearer token is rejected before contacting the auth provider", async () => {
  await assert.rejects(authenticate(""), (e) => e.statusCode === 401);
});

test('web call subscriptions cannot be changed through generic profile payloads', () => {
  assert.deepEqual(store.payload({name:'Resident',webCallsEnabled:true,web_calls_enabled:true,web_call_consent_at:'forged'}), {name:'Resident'});
});

test('notificationService formats English spoken alert text with vehicle number and location', () => {
  const notificationService = require('../src/services/notificationService');
  assert.equal(
    notificationService.buildSpokenAlertText(
      { street: '4th Cross', locality: 'SG Palya' },
      30,
      'KA-01-AB-1234',
    ),
    'TrashBuddy is 30 meters away, vehicle number K A 01 A B 1234, near 4th Cross.',
  );
  assert.equal(
    notificationService.buildSpokenAlertText({ street: '', locality: 'SG Palya' }, 80, ''),
    'TrashBuddy is 80 meters away, near SG Palya.',
  );
  assert.equal(
    notificationService.buildSpokenAlertText({}, 200, 'KA05Z9999'),
    'TrashBuddy is 200 meters away, vehicle number K A 05 Z 9999.',
  );
});
