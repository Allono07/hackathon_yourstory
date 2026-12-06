const https = require('https');
const twilio = require('twilio');

/**
 * Create a Twilio client. When TWILIO_INSECURE_SSL=true (e.g. local dev behind VPN),
 * SSL verification is disabled for Twilio requests only.
 */
function createTwilioClient(accountSid, authToken) {
  const { isInsecureSslEnabled } = require('./insecureSsl');
  const skipSslVerify = isInsecureSslEnabled();
  if (!skipSslVerify) {
    return twilio(accountSid, authToken);
  }

  console.warn('⚠️  INSECURE_SSL enabled — SSL verification disabled for Twilio (dev/VPN only)');

  const httpClient = new twilio.RequestClient({});
  httpClient.axios.defaults.httpsAgent = new https.Agent({ rejectUnauthorized: false });

  return twilio(accountSid, authToken, { httpClient });
}

module.exports = { createTwilioClient };
