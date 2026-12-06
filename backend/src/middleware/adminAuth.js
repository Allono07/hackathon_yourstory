const adminAuthService = require('../services/adminAuthService');

function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.headers['x-admin-token'];

  if (!adminAuthService.isValidToken(token)) {
    return res.status(401).json({ success: false, message: 'Admin authentication required' });
  }

  req.adminToken = token;
  next();
}

module.exports = { requireAdmin };
