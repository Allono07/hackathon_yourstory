const crypto = require('crypto');
const { requireAdmin } = require('./adminAuth');

function requireControlAuth(req, res, next) {
  const expected = process.env.CRON_SECRET;
  const header = req.headers.authorization || '';
  const supplied = header.startsWith('Bearer ')
    ? header.slice(7)
    : req.headers['x-cron-secret'];

  if (expected && typeof supplied === 'string') {
    const expectedBytes = Buffer.from(expected);
    const suppliedBytes = Buffer.from(supplied);
    if (
      expectedBytes.length === suppliedBytes.length &&
      crypto.timingSafeEqual(expectedBytes, suppliedBytes)
    ) {
      req.controlAuth = 'cron';
      return next();
    }
  }

  // Keep interactive admin access working; cron uses its own long-lived secret.
  return requireAdmin(req, res, next);
}

module.exports = { requireControlAuth };
