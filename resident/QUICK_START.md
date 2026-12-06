# Quick Start Guide

## What You Have Now

✅ **Complete Flutter App** with:
- Authentication screen (username == password)
- Home dashboard with FCM token display
- Location registration form with GPS
- Firebase Cloud Messaging integration
- Android Foreground Service for loud alerts
- iOS notification sound support

## Before Running

### 1. Add Firebase Configuration Files

**Android:**
- Download `google-services.json` from Firebase Console
- Place in: `android/app/google-services.json`

**iOS:**
- Download `GoogleService-Info.plist` from Firebase Console
- Place in: `ios/Runner/GoogleService-Info.plist`

### 2. Add Alert Sound Files

Replace the placeholder files in `assets/sounds/`:
- `truck_alert.mp3` - Android alert (any length, will loop for 3 minutes)
- `truck_alert.wav` - iOS alert (max 30 seconds)

### 3. Update Backend Endpoint

The app currently uses: `http://localhost:3000/api/residents`

**To change it:**
- Option 1: Update in `lib/screens/location_registration_screen.dart` line 23
- Option 2: Change it in the app UI during registration

## Running the App

```bash
# Install dependencies (already done)
flutter pub get

# Run on Android
flutter run

# Run on iOS
flutter run -d ios
```

## Testing Workflow

### 1. Login
- Username: `test`
- Password: `test` (same as username)
- Tap **LOGIN**

### 2. Get FCM Token
- Tap **FCM Token** card
- Copy the token
- Save it for sending test notifications

### 3. Register Location
- Tap **Register Location**
- Tap **GET CURRENT LOCATION**
- Grant location permission
- Fill in all fields:
  - Resident ID: e.g., `R1001`
  - Full Name: e.g., `John Doe`
  - Street: e.g., `5th Main`
  - Lane Number: e.g., `3rd Cross`
  - Cross Number: e.g., `A Block`
  - Pincode: e.g., `560001`
- Update API endpoint if needed
- Tap **REGISTER**

### 4. Test Alert Notification

**Get your Firebase Server Key:**
- Firebase Console → Project Settings → Cloud Messaging → Server Key

**Send test notification (Android - with looping sound):**
```bash
curl -X POST https://fcm.googleapis.com/fcm/send \
  -H "Authorization: key=YOUR_SERVER_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "YOUR_FCM_TOKEN",
    "data": {
      "type": "truck_alert",
      "message": "Truck nearby!"
    },
    "priority": "high"
  }'
```

**Send test notification (iOS - 30 second sound):**
```bash
curl -X POST https://fcm.googleapis.com/fcm/send \
  -H "Authorization: key=YOUR_SERVER_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "YOUR_FCM_TOKEN",
    "notification": {
      "title": "🚛 Truck Alert",
      "body": "Waste collection truck nearby!",
      "sound": "truck_alert.wav"
    },
    "data": {
      "type": "truck_alert"
    },
    "priority": "high"
  }'
```

## Expected Behavior

### When Notification is Received:

**Android:**
- Foreground notification appears
- Loud alert sound starts looping
- Sound continues for 3 minutes OR until dismissed
- App shows alert dialog (when in foreground)
- Tap **DISMISS** to stop the alert

**iOS:**
- Notification appears
- 30-second alert sound plays
- Tap notification to open app

## Backend Integration

Your backend should accept POST requests to `/api/residents`:

```json
{
  "id": "R1001",
  "name": "John Doe",
  "latitude": 12.932156,
  "longitude": 77.608923,
  "street": "5th Main",
  "laneNumber": "3rd Cross",
  "crossNumber": "A Block",
  "pincode": "560001"
}
```

Return 2xx status code for success, or error message for failures.

## Sending Alerts from Your Backend

When a truck is near a resident, your backend should send FCM notification:

```javascript
// Example using Node.js firebase-admin
const admin = require('firebase-admin');

async function sendTruckAlert(residentFcmToken) {
  const message = {
    token: residentFcmToken,
    data: {
      type: 'truck_alert',
      message: 'Waste collection truck is nearby!'
    },
    android: {
      priority: 'high'
    },
    apns: {
      headers: {
        'apns-priority': '10'
      },
      payload: {
        aps: {
          sound: 'truck_alert.wav',
          badge: 1
        }
      }
    }
  };
  
  await admin.messaging().send(message);
}
```

## Troubleshooting

**No sound on Android:**
- Check volume is up
- Verify `truck_alert.mp3` is a valid audio file
- Check notification permission granted

**No sound on iOS:**
- Verify `truck_alert.wav` is added to Xcode project
- Check device not in silent mode
- Sound file must be ≤ 30 seconds

**Location not working:**
- Grant location permission in Settings
- Enable location services
- Try on physical device (not simulator)

**FCM not receiving:**
- Check internet connection
- Verify Firebase config files are in place
- Make sure app is registered in Firebase Console

## File Structure Summary

```
lib/
├── main.dart                          # Entry point, Firebase & FCM setup
└── screens/
    ├── login_screen.dart              # Authentication
    ├── home_screen.dart               # Dashboard
    └── location_registration_screen.dart  # Location form

android/app/src/main/kotlin/com/example/resident_app/
├── MainActivity.kt                    # MethodChannel handler
└── AlertService.kt                    # Foreground service

assets/sounds/
├── truck_alert.mp3                    # Android sound (REPLACE)
└── truck_alert.wav                    # iOS sound (REPLACE)

android/app/
└── google-services.json               # ADD THIS

ios/Runner/
└── GoogleService-Info.plist           # ADD THIS
```

## Next Steps

1. ✅ Add Firebase config files
2. ✅ Add real alert sound files
3. ✅ Update backend endpoint
4. ✅ Test on physical device
5. ✅ Send test notifications
6. 🔄 Integrate with your backend
7. 🔄 Deploy to production

## Production Considerations

Before going live:
- Replace demo authentication with real auth
- Add error logging/monitoring
- Test on multiple devices
- Add analytics
- Implement proper user management
- Add notification scheduling
- Consider battery optimization
- Test background restrictions on various Android versions

---

**Need help?** Check SETUP_GUIDE.md and FIREBASE_SETUP.md for detailed instructions.
