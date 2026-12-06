const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

// Prefer FIREBASE_SERVICE_ACCOUNT_JSON; fall back to local gitignored service_1.json when present.
const localServiceAccountPath = path.join(__dirname, 'service_1.json');
const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
  : fs.existsSync(localServiceAccountPath)
    ? require(localServiceAccountPath)
    : null;

if (serviceAccount && !admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
}

module.exports = admin;
