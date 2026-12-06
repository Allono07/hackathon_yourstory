const crypto = require('crypto');
const { OTP_TTL_MS, OTP_RESEND_COOLDOWN_MS } = require('../config/constants');
const { sendOtpEmail, sendAdminSubmissionEmail } = require('./emailService');
const { saveBetaSignup } = require('./supabaseService');

class BetaSignupService {
  constructor() {
    /** @type {Map<string, object>} */
    this.pending = new Map();
  }

  generateOtp() {
    return String(crypto.randomInt(1000, 10000));
  }

  normalizeEmail(email) {
    return String(email).trim().toLowerCase();
  }

  getPending(email) {
    return this.pending.get(this.normalizeEmail(email));
  }

  async requestOtp({ name, email, location, pincode }) {
    const normalizedEmail = this.normalizeEmail(email);
    const existing = this.getPending(normalizedEmail);
    const now = Date.now();

    if (existing && now < existing.resendAvailableAt) {
      const waitSeconds = Math.ceil((existing.resendAvailableAt - now) / 1000);
      const error = new Error(`Please wait ${waitSeconds}s before requesting another OTP`);
      error.statusCode = 429;
      error.retryAfterSeconds = waitSeconds;
      throw error;
    }

    const otp = this.generateOtp();
    const record = {
      name: name.trim(),
      email: normalizedEmail,
      location: location.trim(),
      pincode: String(pincode).trim(),
      otp,
      expiresAt: now + OTP_TTL_MS,
      resendAvailableAt: now + OTP_RESEND_COOLDOWN_MS,
      createdAt: now,
    };

    await sendOtpEmail({ email: normalizedEmail, name: record.name, otp });
    this.pending.set(normalizedEmail, record);

    console.log(`[Beta] OTP sent to ${normalizedEmail}`);

    return {
      email: normalizedEmail,
      expiresInSeconds: OTP_TTL_MS / 1000,
      resendAvailableInSeconds: OTP_RESEND_COOLDOWN_MS / 1000,
    };
  }

  async resendOtp({ email }) {
    const normalizedEmail = this.normalizeEmail(email);
    const existing = this.getPending(normalizedEmail);
    if (!existing) {
      const error = new Error('No pending signup found. Please submit the form again.');
      error.statusCode = 404;
      throw error;
    }

    const now = Date.now();
    if (now < existing.resendAvailableAt) {
      const waitSeconds = Math.ceil((existing.resendAvailableAt - now) / 1000);
      const error = new Error(`Resend available in ${waitSeconds}s`);
      error.statusCode = 429;
      error.retryAfterSeconds = waitSeconds;
      throw error;
    }

    const otp = this.generateOtp();
    existing.otp = otp;
    existing.expiresAt = now + OTP_TTL_MS;
    existing.resendAvailableAt = now + OTP_RESEND_COOLDOWN_MS;

    await sendOtpEmail({ email: normalizedEmail, name: existing.name, otp });
    this.pending.set(normalizedEmail, existing);

    return {
      email: normalizedEmail,
      expiresInSeconds: OTP_TTL_MS / 1000,
      resendAvailableInSeconds: OTP_RESEND_COOLDOWN_MS / 1000,
    };
  }

  async verifyOtp({ email, otp }) {
    const normalizedEmail = this.normalizeEmail(email);
    const pending = this.getPending(normalizedEmail);

    if (!pending) {
      const error = new Error('No pending signup found. Please submit the form again.');
      error.statusCode = 404;
      throw error;
    }

    if (Date.now() > pending.expiresAt) {
      this.pending.delete(normalizedEmail);
      const error = new Error('OTP expired. Please request a new code.');
      error.statusCode = 410;
      throw error;
    }

    if (String(otp).trim() !== pending.otp) {
      const error = new Error('Invalid OTP');
      error.statusCode = 400;
      throw error;
    }

    const saved = await saveBetaSignup({
      name: pending.name,
      email: pending.email,
      location: pending.location,
      pincode: pending.pincode,
    });

    try {
      await sendAdminSubmissionEmail({
        name: pending.name,
        email: pending.email,
        location: pending.location,
        pincode: pending.pincode,
      });
    } catch (err) {
      console.error('[Beta] Admin notification email failed:', err.message);
    }

    this.pending.delete(normalizedEmail);
    console.log(`[Beta] Signup saved for ${normalizedEmail}`);

    return saved;
  }
}

module.exports = new BetaSignupService();
