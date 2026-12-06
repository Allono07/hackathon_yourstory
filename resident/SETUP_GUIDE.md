# Complete Setup Guide

## Step-by-Step Instructions

### Step 1: Install Flutter Dependencies

```bash
cd /Users/allen.thomson/Desktop/sampleapp/waste_vechicle/resident/resident_app
flutter pub get
```

### Step 2: Add Sound Files

You need to add actual sound files to the `assets/sounds/` directory. Currently, there are placeholder files.

**Option 1: Download Free Alarm Sounds**
```bash
# Visit https://freesound.org/ or https://mixkit.co/
# Search for "alarm" or "siren"
# Download a loud, attention-grabbing sound
# Convert to required formats:
# - MP3 for Android (any length)
# - WAV for iOS (max 30 seconds)
```

**Option 2: Use System Sounds**
```bash
# On macOS, you can convert system sounds:
# Find a sound in /System/Library/Sounds/
# Convert to MP3 and WAV format
```

Place the files:
- `assets/sounds/truck_alert.mp3` (for Android)
- `assets/sounds/truck_alert.wav` (for iOS)

### Step 3: Firebase Setup (Android)

1. **Go to Firebase Console**: https://console.firebase.google.com/

2. **Create a New Project** (or use existing)
   - Click "Add project"
   - Name: "Waste Collection Alert" (or your choice)
   - Disable Google Analytics (optional)
   - Click "Create project"

3. **Add Android App**
   - Click the Android icon
   - Package name: `com.example.resident_app`
   - App nickname: "Resident App Android"
   - Debug signing certificate SHA-1: (optional for now)
   - Click "Register app"

4. **Download google-services.json**
   - Click "Download google-services.json"
   - Move it to: `android/app/google-services.json`
   
   ```bash
   # From Downloads folder:
   mv ~/Downloads/google-services.json android/app/
   ```

5. **Enable Cloud Messaging**
   - In Firebase Console, go to "Cloud Messaging"
   - Note your **Server Key** (under "Cloud Messaging API")
   - You'll need this to send notifications

### Step 4: Firebase Setup (iOS)

1. **Add iOS App in Firebase Console**
   - Click the iOS icon
   - Bundle ID: `com.example.residentApp`
   - App nickname: "Resident App iOS"
   - Click "Register app"

2. **Download GoogleService-Info.plist**
   - Click "Download GoogleService-Info.plist"
   - Move it to: `ios/Runner/GoogleService-Info.plist`
   
   ```bash
   # From Downloads folder:
   mv ~/Downloads/GoogleService-Info.plist ios/Runner/
   ```

3. **Open Xcode and Add Sound File**
   ```bash
   open ios/Runner.xcworkspace
   ```
   
   - In Xcode, right-click on "Runner" folder
   - Select "Add Files to Runner"
   - Choose `assets/sounds/truck_alert.wav`
   - Make sure "Copy items if needed" is checked
   - Click "Add"

4. **Configure APNs (Apple Push Notification service)**
   - Go to Apple Developer Portal
   - Create APNs certificate
   - Upload to Firebase Console → Cloud Messaging → APNs Certificates

### Step 5: Update API Endpoint (Optional)

If you have a backend server running, update the endpoint in `lib/screens/location_registration_screen.dart`:

```dart
final _apiEndpointController = TextEditingController(
  text: 'http://YOUR_SERVER_IP:3000/api/residents', // Update this
);
```

Or you can update it at runtime in the app.

### Step 6: Build and Run

**For Android:**
```bash
flutter run
```

**For iOS:**
```bash
flutter run -d ios
# Or open in Xcode:
open ios/Runner.xcworkspace
# Then click Run button
```

### Step 7: Test the App

1. **Login**
   - Open the app
   - Enter any matching username/password (e.g., "test" / "test")
   - Tap LOGIN

2. **Get FCM Token**
   - From home screen, tap "FCM Token"
   - Copy the token (you'll need this for testing)

3. **Register Location**
   - Tap "Register Location"
   - Tap "Get Current Location"
   - Grant location permission
   - Fill in the form fields
   - Tap REGISTER

4. **Test Notifications**

   Get your Firebase Server Key from Firebase Console → Project Settings → Cloud Messaging

   **For Android (with looping sound):**
   ```bash
   curl -X POST https://fcm.googleapis.com/fcm/send \
     -H "Authorization: key=YOUR_FIREBASE_SERVER_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "to": "YOUR_DEVICE_FCM_TOKEN",
       "data": {
         "type": "truck_alert",
         "message": "Waste collection truck nearby!"
       },
       "priority": "high"
     }'
   ```

   **For iOS (with 30-second sound):**
   ```bash
   curl -X POST https://fcm.googleapis.com/fcm/send \
     -H "Authorization: key=YOUR_FIREBASE_SERVER_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "to": "YOUR_DEVICE_FCM_TOKEN",
       "notification": {
         "title": "🚛 Truck Alert",
         "body": "Waste collection truck nearby!",
         "sound": "truck_alert.wav"
       },
       "data": {
         "type": "truck_alert"
       },
       "priority": "high",
       "content_available": true
     }'
   ```

## Verification Checklist

- [ ] Flutter dependencies installed (`flutter pub get`)
- [ ] Sound files added to `assets/sounds/`
- [ ] Firebase project created
- [ ] `google-services.json` in `android/app/`
- [ ] `GoogleService-Info.plist` in `ios/Runner/`
- [ ] Cloud Messaging enabled in Firebase
- [ ] App builds successfully
- [ ] Login works
- [ ] Location permission granted
- [ ] Location registration works
- [ ] FCM token obtained
- [ ] Test notification received
- [ ] Alert sound plays loudly

## Common Issues

### Issue: "google-services.json not found"
**Solution:** Make sure file is in `android/app/google-services.json`

### Issue: "No sound playing on Android"
**Solution:** 
1. Check that `truck_alert.mp3` exists in `assets/sounds/`
2. Make sure it's a valid MP3 file
3. Check device volume is up
4. Try with headphones to confirm

### Issue: "Location permission denied"
**Solution:** Go to device Settings → Apps → Resident App → Permissions → Location → Allow

### Issue: "Build fails on Android"
**Solution:**
```bash
cd android
./gradlew clean
cd ..
flutter clean
flutter pub get
flutter run
```

### Issue: "FCM token is null"
**Solution:**
1. Make sure Firebase is configured correctly
2. Check internet connection
3. Restart the app

### Issue: "iOS notification doesn't play sound"
**Solution:**
1. Ensure `truck_alert.wav` is added to Xcode project
2. Sound must be 30 seconds or less
3. Check device is not in silent mode
4. APNs certificate must be uploaded to Firebase

## Next Steps

1. **Replace sound files** with actual loud alarm sounds
2. **Set up backend server** for location registration
3. **Implement real authentication** (replace username==password)
4. **Add more features**:
   - Collection schedule
   - Alert history
   - Multiple alert tones
   - Snooze functionality
   - User preferences

## Backend Server Example

Here's a simple Node.js/Express server for testing:

```javascript
const express = require('express');
const app = express();
app.use(express.json());

app.post('/api/residents', (req, res) => {
  console.log('Resident registration:', req.body);
  res.status(200).json({ 
    success: true, 
    message: 'Resident registered successfully',
    data: req.body 
  });
});

app.listen(3000, () => {
  console.log('Server running on http://localhost:3000');
});
```

Save as `server.js` and run:
```bash
npm install express
node server.js
```

Update endpoint to your machine's IP:
```
http://YOUR_IP_ADDRESS:3000/api/residents
```

## Support

For questions or issues, refer to:
- [Flutter Documentation](https://docs.flutter.dev/)
- [Firebase Documentation](https://firebase.google.com/docs)
- [Android Foreground Services](https://developer.android.com/develop/background-work/services/foreground-services)
