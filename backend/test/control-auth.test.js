const test = require('node:test');
const assert = require('node:assert/strict');
const { requireControlAuth } = require('../src/middleware/controlAuth');

test('control auth accepts exact configured cron bearer secret', () => {
  const original = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'a'.repeat(48);
  const req = { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } };
  let next = false;
  requireControlAuth(req, {}, () => { next = true; });
  assert.equal(next, true);
  assert.equal(req.controlAuth, 'cron');
  if (original === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = original;
});

test('control auth rejects short/wrong secret and falls back to admin authentication', () => {
  const original = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'a'.repeat(48);
  const req = { headers: { authorization: 'Bearer wrong' } };
  let next = false;
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  requireControlAuth(req, res, () => { next = true; });
  assert.equal(next, false);
  assert.equal(res.code, 401);
  if (original === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = original;
});
