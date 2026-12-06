const betaSignupService = require('../services/betaSignupService');

class BetaController {
  async requestOtp(req, res) {
    try {
      const result = await betaSignupService.requestOtp(req.body);
      res.json({ success: true, ...result });
    } catch (error) {
      const status = error.statusCode || 500;
      console.error('[Beta] request-otp failed:', error.message);
      res.status(status).json({
        success: false,
        message: error.message,
        retryAfterSeconds: error.retryAfterSeconds,
      });
    }
  }

  async resendOtp(req, res) {
    try {
      const result = await betaSignupService.resendOtp(req.body);
      res.json({ success: true, ...result });
    } catch (error) {
      const status = error.statusCode || 500;
      res.status(status).json({
        success: false,
        message: error.message,
        retryAfterSeconds: error.retryAfterSeconds,
      });
    }
  }

  async verifyOtp(req, res) {
    try {
      const data = await betaSignupService.verifyOtp(req.body);
      res.json({ success: true, message: 'Beta signup completed', data });
    } catch (error) {
      const status = error.statusCode || 500;
      res.status(status).json({ success: false, message: error.message });
    }
  }
}

module.exports = new BetaController();
