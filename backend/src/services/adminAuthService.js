const crypto = require('crypto');
const { ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_SESSION_TTL_MS } = require('../config/constants');

class AdminAuthService {
  constructor() {
    this.sessions = new Map();
  }

  login(username, password) {
    if (!ADMIN_PASSWORD || username !== ADMIN_USERNAME || password !== ADMIN_PASSWORD) {
      return null;
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
    this.sessions.set(token, { expiresAt });

    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  logout(token) {
    if (token) this.sessions.delete(token);
  }

  isValidToken(token) {
    if (!token) return false;
    const session = this.sessions.get(token);
    if (!session) return false;
    if (Date.now() > session.expiresAt) {
      this.sessions.delete(token);
      return false;
    }
    return true;
  }
}

module.exports = new AdminAuthService();
