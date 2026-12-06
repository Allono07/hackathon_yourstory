#!/usr/bin/env node

/**
 * FCM Test Script - Data-Only Notification (Using Firebase Admin SDK)
 * 
 * Setup:
 *   1. npm install firebase-admin
 *   2. Download service account JSON from Firebase Console
 *   3. Run: node test_fcm_simple.js
 */

const admin = require('firebase-admin');
const readline = require('readline');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function question(query) {
  return new Promise(resolve => rl.question(query, resolve));
}

async function main() {
  console.log('==========================================');
  console.log('🧪 FCM Data-Only Notification Test');
  console.log('==========================================\n');

  // Get service account path
  const serviceAccountPath = await question('Enter FULL PATH to your service account JSON file: ');
  
  try {
    // Initialize Firebase Admin
    const serviceAccount = require(serviceAccountPath);
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });

    console.log('✅ Firebase Admin initialized\n');

    // Get FCM token
    const fcmToken = await question('Enter your FCM token from the app: ');

    console.log('\n==========================================');
    console.log('📤 Sending DATA-ONLY notification...');
    console.log(`   To: ${fcmToken.substring(0, 20)}...`);
    console.log('   Type: Data-only (no notification field)');
    console.log('==========================================\n');

    // Send data-only message
    const message = {
      token: fcmToken,
      data: {
        title: 'Waste Collection Alert',
        body: 'Waste collection vehicle is 150m away',
        checkpointId: 'CP001',
        driverId: 'DRV123',
        distance: '150',
        timestamp: new Date().toISOString()
      },
      android: {
        priority: 'high'
      }
    };

    const response = await admin.messaging().send(message);

    console.log('==========================================');
    console.log('✅ Notification sent successfully!');
    console.log('==========================================\n');
    console.log('📥 FCM Response:', response);
    console.log('\n🔍 Now check your device:');
    console.log('   1. Sound should play (even if app is killed)');
    console.log('   2. Check logcat: adb logcat | grep MyFCMService\n');
    console.log('Expected logs:');
    console.log('   MyFCMService: 📨 Message received in MyFirebaseMessagingService');
    console.log('   MyFCMService: ✅ No notification field (data-only message - GOOD for background)');
    console.log('   MyFCMService: 🚛 TRUCK ALERT DETECTED!');
    console.log('   AlertService: ⚡ AlertService.onStartCommand() called\n');

  } catch (error) {
    console.error('\n==========================================');
    console.error('❌ Error sending notification!');
    console.error('==========================================\n');
    console.error('Error:', error.message);
    console.error('\nCommon issues:');
    console.error('   1. Wrong path to service account JSON');
    console.error('   2. firebase-admin not installed (run: npm install firebase-admin)');
    console.error('   3. Wrong FCM Token\n');
  }

  rl.close();
  process.exit(0);
}

main();
