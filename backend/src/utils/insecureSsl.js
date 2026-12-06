const https = require('https');

let applied = false;

function isInsecureSslEnabled() {
  return (
    process.env.INSECURE_SSL === 'true' ||
    process.env.EMAILJS_INSECURE_SSL === 'true' ||
    process.env.TWILIO_INSECURE_SSL === 'true'
  );
}

/**
 * Disable TLS certificate verification for outbound HTTPS (local dev / VPN only).
 * EmailJS uses node:https; Supabase/fetch respect NODE_TLS_REJECT_UNAUTHORIZED.
 */
function applyInsecureSslIfNeeded() {
  if (!isInsecureSslEnabled() || applied) {
    return;
  }

  applied = true;
  https.globalAgent = new https.Agent({ rejectUnauthorized: false });
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

  console.warn(
    '⚠️  INSECURE_SSL enabled — TLS certificate verification disabled (dev/VPN only). Do not use in production.'
  );
}

module.exports = { isInsecureSslEnabled, applyInsecureSslIfNeeded };
