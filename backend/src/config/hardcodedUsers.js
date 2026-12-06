/**
 * Hardcoded users for personal / Render deployment.
 * Edit these values or override via environment variables.
 *
 * notificationPreference: 'push' | 'call' | 'both'
 * communicationsEnabled: true = send alerts when in range (default ON)
 */

function parseEnvBool(value, defaultValue = true) {
  if (value === undefined || value === null || value === '') return defaultValue;
  const normalized = String(value).toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

const RESIDENTS = [
  {
    id: process.env.RESIDENT_1_PHONE || '8129445708',
    name: process.env.RESIDENT_1_NAME || 'Allen Thomson',
    phoneNumber: process.env.RESIDENT_1_PHONE || '8129445708',
    password: process.env.RESIDENT_1_PASSWORD || '1122',
    latitude: parseFloat(process.env.RESIDENT_1_LAT) || 12.930661,
    longitude: parseFloat(process.env.RESIDENT_1_LNG) || 77.606566,
    address: process.env.RESIDENT_1_ADDRESS || '1st Cross,SG Palya, Bharathi Layout',
    fcmToken: process.env.RESIDENT_1_FCM_TOKEN || null,
    notificationPreference: process.env.RESIDENT_1_PREFERENCE || 'both',
    communicationsEnabled: parseEnvBool(process.env.RESIDENT_1_COMMUNICATIONS_ENABLED, true),
  },
  {
    id: process.env.RESIDENT_2_PHONE || '9074372489',
    name: process.env.RESIDENT_2_NAME || 'Jithu Varghese',
    phoneNumber: process.env.RESIDENT_2_PHONE || '9074372489',
    password: process.env.RESIDENT_2_PASSWORD || '1122',
    latitude: parseFloat(process.env.RESIDENT_2_LAT) || 12.930661,
    longitude: parseFloat(process.env.RESIDENT_2_LNG) || 77.606566,
    address: process.env.RESIDENT_2_ADDRESS || '1st Cross,SG Palya, Bharathi Layout, Bangalore',
    fcmToken: process.env.RESIDENT_2_FCM_TOKEN || null,
    notificationPreference: process.env.RESIDENT_2_PREFERENCE || 'both',
    communicationsEnabled: parseEnvBool(process.env.RESIDENT_2_COMMUNICATIONS_ENABLED, false),
  },
  {
    id: process.env.RESIDENT_3_PHONE || '7994547383',
    name: process.env.RESIDENT_3_NAME || 'Green Ramesh',
    phoneNumber: process.env.RESIDENT_3_PHONE || '7994547383',
    password: process.env.RESIDENT_3_PASSWORD || 'password3',
    latitude: parseFloat(process.env.RESIDENT_3_LAT) || 12.931800,
    longitude: parseFloat(process.env.RESIDENT_3_LNG) || 77.608500,
    address: process.env.RESIDENT_3_ADDRESS || 'Meesho, Marathahalli, Bangalore',
    fcmToken: process.env.RESIDENT_3_FCM_TOKEN || null,
    notificationPreference: process.env.RESIDENT_3_PREFERENCE || 'call',
    communicationsEnabled: parseEnvBool(process.env.RESIDENT_3_COMMUNICATIONS_ENABLED, false),
  },
  {
    id: process.env.RESIDENT_1_PHONE || '9778473374',
    name: process.env.RESIDENT_1_NAME || 'Dhanwin & Hiran',
    phoneNumber: process.env.RESIDENT_1_PHONE || '9778473374',
    password: process.env.RESIDENT_1_PASSWORD || '1122',
    latitude: parseFloat(process.env.RESIDENT_1_LAT) || 12.933529,
    longitude: parseFloat(process.env.RESIDENT_1_LNG) || 77.608091,
    address: process.env.RESIDENT_1_ADDRESS || '2nd Cross,SG Palya, Bhavani Nagar, Bangalore',
    fcmToken: process.env.RESIDENT_1_FCM_TOKEN || null,
    notificationPreference: process.env.RESIDENT_1_PREFERENCE || 'both',
    communicationsEnabled: parseEnvBool(process.env.RESIDENT_1_COMMUNICATIONS_ENABLED, true),
  }
];

const DRIVER_IDS = process.env.DRIVER_IDS
  ? process.env.DRIVER_IDS.split(',').map((id) => id.trim()).filter(Boolean)
  : [
      process.env.DRIVER_ID || 'rider-1',
      'rider-tb-sg-X1',
    ];

module.exports = {
  DRIVER_IDS,
  /** @deprecated use DRIVER_IDS */
  DRIVER_ID: DRIVER_IDS[0],
  RESIDENTS,
};
