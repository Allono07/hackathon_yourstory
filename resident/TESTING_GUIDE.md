# Testing Background/Killed FCM Notifications

## 🧪 Testing Steps

### 1. Install the App
```bash
cd /Users/allen.thomson/Desktop/sampleapp/waste_vechicle/resident/resident_app
adb install -r build/app/outputs/flutter-apk/app-debug.apk
```

### 2. Start Monitoring Logs
Open a terminal and run:
```bash
adb logcat -c && adb logcat | grep -E "(AlertService|MyFCMService)"
```

Leave this running to see all service activity.

### 3. Get the FCM Token
1. Open the app
2. Login with any credentials
3. On the home screen, tap the "Show FCM Token" button
4. Copy the FCM token (it starts with something like `eXA...` or `d8F...`)

### 4. Test Scenarios

#### 📱 Scenario A: Foreground (App Open)
1. Keep the app open on the home screen
2. Send FCM notification (see "Sending Test Notification" below)
3. **Expected Result:**
   - Log shows: `📨 Message received in MyFirebaseMessagingService`
   - Log shows: `🚛 TRUCK ALERT DETECTED!`
   - Log shows: `⚡ AlertService.onStartCommand() called`
   - Log shows: `🔊 Starting alert sound playback...`
   - Sound plays with WhatsApp-style ringing (play → 1.5s pause → repeat)
   - Dialog appears with truck details
   - Sound plays for 3 minutes or until dismissed

#### 📲 Scenario B: Background (App in Recents)
1. Open the app, then press Home button (app goes to background)
2. Send FCM notification
3. **Expected Result:**
   - Log shows: `📨 Message received in MyFirebaseMessagingService`
   - Log shows: `🚛 TRUCK ALERT DETECTED!`
   - Log shows: `⚡ AlertService.onStartCommand() called`
   - Log shows: `🔊 Starting alert sound playback...`
   - Notification appears in status bar: "🚛 Waste Collection Truck Nearby!"
   - Sound plays for 3 minutes
   - Tapping notification opens app and shows dialog

#### 💀 Scenario C: Killed (Most Critical!)
1. Open the app
2. **Swipe it away from recent apps** (kill it completely)
3. Send FCM notification
4. **Expected Result:**
   - Log shows: `📨 Message received in MyFirebaseMessagingService`
   - Log shows: `🚛 TRUCK ALERT DETECTED!`
   - Log shows: `⚡ AlertService.onStartCommand() called`
   - Log shows: `🔊 Starting alert sound playback...`
   - Notification appears in status bar
   - **Sound should play even though app is killed!**
   - Sound plays for 3 minutes

## 📤 Sending Test Notification

### Option 1: Using Firebase Console (Easiest)
1. Go to https://console.firebase.google.com
2. Select your project
3. Go to "Cloud Messaging" → "Send your first message"
4. Enter notification:
   - **Title:** Waste Collection Alert
   - **Body:** Waste collection vehicle is nearby
5. Click "Next"
6. Under "Target", select "Single device" and paste your FCM token
7. Click "Next"
8. Under "Additional options" → "Custom data", add:
   - Key: `checkpointId`, Value: `CP001`
   - Key: `driverId`, Value: `DRV123`
   - Key: `distance`, Value: `150`
   - Key: `timestamp`, Value: `2025-10-28T10:30:00Z`
9. Click "Review" → "Publish"

### Option 2: Using cURL
```bash
# Replace YOUR_SERVER_KEY with your Firebase Server Key
# Replace YOUR_FCM_TOKEN with the token from the app

curl -X POST https://fcm.googleapis.com/fcm/send \
  -H "Authorization: key=YOUR_SERVER_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "YOUR_FCM_TOKEN",
    "notification": {
      "title": "Waste Collection Alert",
      "body": "Waste collection vehicle is nearby"
    },
    "data": {
      "checkpointId": "CP001",
      "driverId": "DRV123",
      "distance": "150",
      "timestamp": "2025-10-28T10:30:00Z"
    },
    "priority": "high"
  }'
```

### Option 3: Using Backend API
If you have a backend API endpoint for sending FCM notifications:
```bash
curl -X POST https://your-backend.com/api/send-alert \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "user123",
    "checkpointId": "CP001",
    "driverId": "DRV123",
    "distance": 150,
    "timestamp": "2025-10-28T10:30:00Z"
  }'
```

## 🔍 What to Look For in Logs

### ✅ SUCCESS - Logs you should see:
```
MyFCMService: =========================================
MyFCMService: 📨 Message received in MyFirebaseMessagingService
MyFCMService: From: <sender-id>
MyFCMService: Data: {checkpointId=CP001, driverId=DRV123, distance=150, timestamp=2025-10-28T10:30:00Z}
MyFCMService: Has checkpointId: true
MyFCMService: Has distance: true
MyFCMService: 🚛 TRUCK ALERT DETECTED!
MyFCMService:    Checkpoint: CP001
MyFCMService:    Driver: DRV123
MyFCMService:    Distance: 150m
MyFCMService:    Timestamp: 2025-10-28T10:30:00Z
MyFCMService: Starting AlertService...
MyFCMService: ✅ AlertService started successfully!

AlertService: ========================================
AlertService: ⚡ AlertService.onStartCommand() called
AlertService: ========================================
AlertService: ✅ Notification channel 'TruckAlertChannel' created
AlertService: ✅ Foreground service started with notification
AlertService: 🔊 Starting alert sound playback...
AlertService: ✅ Alert sound started successfully
AlertService: ⏰ Auto-stop scheduled for 3 minutes
AlertService: 🎵 Sound playback completed, waiting 1500ms before replay...
AlertService: 🔁 Replaying sound...
(... repeats every ~3 seconds for 3 minutes)
```

### ❌ FAILURE - Logs that indicate problems:

**If MyFCMService never receives the message:**
```
(no logs at all)
```
**Possible causes:**
- FCM token is wrong/expired
- Notification doesn't have `checkpointId` + `distance` in data payload
- Firebase project configuration issue
- App doesn't have FCM registration

**If AlertService fails to start:**
```
MyFCMService: ❌ ERROR starting AlertService
```
**Possible causes:**
- Battery optimization killing the service
- Missing permissions in AndroidManifest
- Service not properly registered

**If sound doesn't play:**
```
AlertService: ❌ ERROR starting alert sound
```
**Possible causes:**
- Sound file `truck_beep.mp3` is missing or corrupted
- File path is wrong
- MediaPlayer initialization failed

## 🔧 Troubleshooting

### Problem: No logs appear when app is killed
**Solution:**
1. Check if battery optimization is enabled for the app
2. Go to Settings → Apps → resident_app → Battery → "Unrestricted"
3. Also check "Auto-start" and "Background activity" permissions

### Problem: Sound doesn't play
**Solution:**
1. Check if sound files exist:
   ```bash
   ls -la /Users/allen.thomson/Desktop/sampleapp/waste_vechicle/resident/resident_app/assets/sounds/
   ```
2. Replace with actual sound files (not empty/placeholder files)
3. Test sound file is valid: Play it on your computer first

### Problem: Service starts but stops immediately
**Solution:**
1. Check logs for exceptions
2. Ensure foreground notification is created before service starts
3. Check if FOREGROUND_SERVICE permission is granted

### Problem: "MissingPluginException" appears
**Solution:**
- This should NOT happen anymore since we removed Flutter Firebase plugin
- If you see this, Flutter plugin might still be cached
- Run: `flutter clean && flutter pub get && flutter build apk --debug`

## 📊 Expected Behavior Summary

| App State | FCM Received? | Service Starts? | Sound Plays? | Dialog Shows? |
|-----------|---------------|-----------------|--------------|---------------|
| Foreground | ✅ Yes | ✅ Yes | ✅ Yes (3 min) | ✅ Yes |
| Background | ✅ Yes | ✅ Yes | ✅ Yes (3 min) | ❌ No (until tapped) |
| Killed | ✅ Yes | ✅ Yes | ✅ Yes (3 min) | ❌ No (until tapped) |

## 🎯 Success Criteria

The test is SUCCESSFUL if:
1. ✅ Logs show `📨 Message received in MyFirebaseMessagingService` in all 3 states
2. ✅ Logs show `⚡ AlertService.onStartCommand() called` in all 3 states
3. ✅ Sound plays for 3 minutes in all 3 states
4. ✅ No "MissingPluginException" errors
5. ✅ Notification channel "TruckAlertChannel" appears in Android settings

---

**Next Steps After Testing:**
- Replace `truck_beep.mp3` with actual loud alert sound
- Test on different Android versions (8.0+, 10, 11, 12, 13, 14)
- Test with device in DND (Do Not Disturb) mode
- Integrate with real backend API
