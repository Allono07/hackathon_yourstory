const test = require("node:test");
const assert = require("node:assert/strict");
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SECRET_KEY = "test-only";
const { db } = require("../src/services/userStore");
const { authenticate } = require("../src/middleware/mobileAuth");
const client = db();
const user = {
  id: "user-one",
  phone: "919876543210",
  phone_confirmed_at: new Date().toISOString(),
};
const token = (claims) =>
  `header.${Buffer.from(JSON.stringify({ sub: user.id, session_id: "session-one", exp: Math.floor(Date.now() / 1000) + 60, ...claims })).toString("base64url")}.signature`;
let revoked = false,
  authError = false;
client.rpc = async () => ({ data: true, error: null });
client.auth.getUser = async () =>
  authError
    ? { data: {}, error: new Error("invalid") }
    : { data: { user }, error: null };
client.from = () => ({
  select() {
    return this;
  },
  eq() {
    return this;
  },
  async maybeSingle() {
    return {
      data: { session_id: "session-one", revoked_at: revoked ? "now" : null },
    };
  },
});
test("verified tokens are bound to subject, expiry and session", async () => {
  assert.equal((await authenticate(token())).user.id, user.id);
  await assert.rejects(
    authenticate(token({ sub: "other-user" })),
    (e) => e.statusCode === 401,
  );
  await assert.rejects(
    authenticate(token({ exp: 1 })),
    (e) => e.statusCode === 401,
  );
  await assert.rejects(
    authenticate(token({ session_id: null })),
    (e) => e.statusCode === 401,
  );
});
test("logout tombstone blocks subsequent requests but permits an idempotent logout retry", async () => {
  revoked = true;
  await assert.rejects(authenticate(token()), (e) => e.statusCode === 401);
  assert.equal((await authenticate(token(), true)).sessionId, "session-one");
  revoked = false;
});
test("unverified forged tokens cannot use decoded identity", async () => {
  authError = true;
  await assert.rejects(authenticate(token()), (e) => e.statusCode === 401);
  authError = false;
});
