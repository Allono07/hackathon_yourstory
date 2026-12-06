# Quick Start Guide 🚀

## ⚡ Fastest Way to Get Started

### 1. Install Dependencies (DONE ✅)
```bash
flutter pub get
```

### 2. Add Sound Files (REQUIRED)

You need to replace the placeholder sound files with actual alarm sounds:

**Download free alarm sounds from:**
- https://freesound.org/ (search: "alarm" or "siren")
- https://mixkit.co/free-sound-effects/alarm/

**Replace these files:**
```
assets/sounds/truck_alert.mp3  (for Android)
assets/sounds/truck_alert.wav  (for iOS, max 30 seconds)
```

### 3. Firebase Setup (REQUIRED)

#### Quick Firebase Setup:

1. **Visit**: https://console.firebase.google.com/
2. **Create Project**: "Waste Collection Alert"
3. **Add Android App**:
   - Package: `com.example.resident_app`
   - Download `google-services.json`
   - Move to: `android/app/google-services.json`

4. **Add iOS App**:
   - Bundle ID: `com.example.residentApp`
   - Download `GoogleService-Info.plist`
   - Move to: `ios/Runner/GoogleService-Info.plist`

5. **Enable Cloud Messaging**:
   - Go to Project Settings → Cloud Messaging
   - Copy your Server Key (for sending test notifications)

### 4. Run the App

```bash
# Android
flutter run

# iOS
flutter run -d ios
```

### 5. Quick Test

1. **Login**: Username and password must be the same (e.g., "test"/"test")
2. **Get FCM Token**: Tap "FCM Token" button on home screen
3. **Send Test Alert**:

```bash
# Replace YOUR_SERVER_KEY and YOUR_FCM_TOKEN
curl -X POST https://fcm.googleapis.com/fcm/send \
  -H "Authorization: key=YOUR_SERVER_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "YOUR_FCM_TOKEN",
    "data": {
      "type": "truck_alert",
      "message": "Test alert!"
    },
    "priority": "high"
  }'
```

## 📱 App Features

### Login Screen
- Enter same value for username and password
- Login state persists across sessions

### Home Screen
- View FCM token
- Register location
- Access quick actions

### Location Registration
- Auto-fetch GPS coordinates
- Complete address form
- Submit to backend API

### Alert System
- **Android**: 3-minute looping alarm
- **iOS**: 30-second loud sound
- High-priority notifications
- Dismiss functionality

## 🔧 Configuration

### Update API Endpoint

Edit `lib/screens/location_registration_screen.dart`:

```dart
final _apiEndpointController = TextEditingController(
  text: 'http://YOUR_SERVER_IP:3000/api/residents',
);
```

Or update it in the app's Location Registration screen.

## 📝 API Format

Your backend should accept:

```json
POST /api/residents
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

## ⚠️ Important Notes

1. **Sound Files**: MUST add real sound files (placeholders won't work)
2. **Firebase**: MUST complete Firebase setup (app won't run without it)
3. **Permissions**: Grant location permission when prompted
4. **Volume**: Turn up device volume to hear alerts
5. **Background**: Android foreground service keeps sound playing even when app is closed

## 🐛 Quick Troubleshooting

| Issue | Solution |
|-------|----------|
| No sound | Add actual sound files to `assets/sounds/` |
| Build fails | Check `google-services.json` is in `android/app/` |
| No FCM token | Verify Firebase configuration |
| Location fails | Grant location permission in settings |
| API error | Check endpoint URL and server status |

## 📚 Full Documentation

- **SETUP_GUIDE.md** - Complete step-by-step setup
- **FIREBASE_SETUP.md** - Detailed Firebase configuration
- **README.md** - Full project documentation

## 🎯 What's Working Now

✅ Flutter project structure
✅ Dependencies installed
✅ Login with SharedPreferences
✅ Home screen with navigation
✅ Location registration form
✅ FCM integration
✅ Android Foreground Service
✅ iOS notification setup
✅ Method Channel for native calls

## ⏭️ Next Steps

1. ✅ Add actual sound files
2. ✅ Complete Firebase setup
3. ✅ Run the app
4. ✅ Test notifications
5. ✅ Deploy backend API
6. ✅ Test end-to-end flow

---

**Need Help?** Check SETUP_GUIDE.md for detailed instructions!
