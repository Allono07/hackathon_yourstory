# Architecture Overview

## System Flow

```
┌─────────────────────────────────────────────────────────────────────┐
│                         WASTE COLLECTION SYSTEM                      │
└─────────────────────────────────────────────────────────────────────┘

┌──────────────────┐         ┌──────────────────┐         ┌──────────────────┐
│   Resident App   │◄────────│  Your Backend    │◄────────│   Truck GPS      │
│   (Flutter)      │         │   Server         │         │   Tracking       │
└──────────────────┘         └──────────────────┘         └──────────────────┘
         │                            │
         │                            │
         ▼                            ▼
┌──────────────────┐         ┌──────────────────┐
│   Firebase FCM   │         │   Database       │
│   (Messaging)    │         │ (Resident Data)  │
└──────────────────┘         └──────────────────┘
```

## Component Architecture

### Flutter App (Resident App)

```
┌─────────────────────────────────────────────────────────────┐
│                        Main.dart                             │
│  - Firebase initialization                                   │
│  - FCM background handler                                    │
│  - FCM foreground handler                                    │
│  - MethodChannel for native Android communication           │
└─────────────────────────────────────────────────────────────┘
                              │
        ┌─────────────────────┼─────────────────────┐
        │                     │                     │
        ▼                     ▼                     ▼
┌──────────────┐    ┌──────────────┐    ┌──────────────────┐
│LoginScreen   │    │ HomeScreen   │    │ LocationScreen   │
│              │    │              │    │                  │
│- Username    │    │- FCM Token   │    │- GPS Fetch       │
│- Password    │    │- Dashboard   │    │- Form Fields     │
│- Auth State  │    │- Navigation  │    │- API Submit      │
└──────────────┘    └──────────────┘    └──────────────────┘
```

### Android Native (Alert Service)

```
┌─────────────────────────────────────────────────────────────┐
│                    MainActivity.kt                           │
│                                                              │
│  MethodChannel Handler:                                     │
│  - startAlertService() → Starts AlertService                │
│  - stopAlertService() → Stops AlertService                  │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                     AlertService.kt                          │
│                  (Foreground Service)                        │
│                                                              │
│  1. Creates high-priority notification                      │
│  2. Loads truck_alert.mp3 from assets                       │
│  3. Plays sound in loop with USAGE_ALARM                    │
│  4. Auto-stops after 3 minutes                              │
│  5. Provides dismiss action                                 │
└─────────────────────────────────────────────────────────────┘
```

### iOS Native (Notification Handling)

```
┌─────────────────────────────────────────────────────────────┐
│                    AppDelegate.swift                         │
│                                                              │
│  - Firebase configuration                                    │
│  - Notification permissions (including critical alerts)     │
│  - UNUserNotificationCenter delegate                        │
│  - Foreground notification presentation                     │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                  iOS Notification System                     │
│                                                              │
│  - Plays truck_alert.wav (30 sec max)                       │
│  - Shows notification banner                                │
│  - Triggers on FCM notification with sound field            │
└─────────────────────────────────────────────────────────────┘
```

## Data Flow: Location Registration

```
1. User taps "Register Location"
   │
   ▼
2. App requests GPS permission
   │
   ▼
3. Geolocator fetches coordinates
   │   (latitude, longitude)
   ▼
4. User fills form:
   │   - Resident ID
   │   - Name
   │   - Street, Lane, Cross, Pincode
   ▼
5. App sends POST to backend:
   │
   │   POST /api/residents
   │   {
   │     "id": "R1001",
   │     "name": "John Doe",
   │     "latitude": 12.932156,
   │     "longitude": 77.608923,
   │     "street": "5th Main",
   │     "laneNumber": "3rd Cross",
   │     "crossNumber": "A Block",
   │     "pincode": "560001"
   │   }
   │
   ▼
6. Backend stores data
   │
   ▼
7. Response sent to app
   │
   ▼
8. Success/Error displayed to user
```

## Data Flow: Alert Notification (Android)

```
1. Truck GPS detects proximity to resident
   │
   ▼
2. Backend determines resident to notify
   │
   ▼
3. Backend sends FCM message:
   │
   │   POST https://fcm.googleapis.com/fcm/send
   │   Authorization: key=SERVER_KEY
   │   {
   │     "to": "resident_fcm_token",
   │     "data": {
   │       "type": "truck_alert",
   │       "message": "Truck nearby!"
   │     },
   │     "priority": "high"
   │   }
   │
   ▼
4. Firebase delivers to device
   │
   ├─── App Foreground ───────┬─── App Background/Closed
   │                           │
   ▼                           ▼
5a. onMessage handler      5b. onBackgroundMessage handler
   │                           │
   ▼                           ▼
6. MethodChannel call: startAlertService()
   │
   ▼
7. MainActivity starts AlertService
   │
   ▼
8. AlertService (Foreground Service):
   │   - Creates notification
   │   - Loads truck_alert.mp3
   │   - Plays sound in loop
   │   - Sets 3-minute timer
   │
   ▼
9. Sound plays loudly for 3 minutes OR until dismissed
   │
   ▼
10. Service auto-stops or user dismisses
```

## Data Flow: Alert Notification (iOS)

```
1. Truck GPS detects proximity to resident
   │
   ▼
2. Backend determines resident to notify
   │
   ▼
3. Backend sends FCM message:
   │
   │   POST https://fcm.googleapis.com/fcm/send
   │   Authorization: key=SERVER_KEY
   │   {
   │     "to": "resident_fcm_token",
   │     "notification": {
   │       "title": "Truck Alert",
   │       "body": "Waste collection truck nearby!",
   │       "sound": "truck_alert.wav"
   │     },
   │     "data": {
   │       "type": "truck_alert"
   │     },
   │     "priority": "high",
   │     "apns": {
   │       "headers": {
   │         "apns-priority": "10"
   │       }
   │     }
   │   }
   │
   ▼
4. Firebase delivers to device via APNs
   │
   ▼
5. iOS plays truck_alert.wav (30 seconds)
   │
   ▼
6. User sees notification banner
   │
   ▼
7. User taps notification → App opens
```

## Technology Stack

### Frontend (Flutter)
- **Framework:** Flutter 3.9.2+
- **Language:** Dart
- **State Management:** setState (can be upgraded to Riverpod/BLoC)
- **Storage:** shared_preferences
- **Location:** geolocator, permission_handler
- **HTTP:** http package
- **Firebase:** firebase_core, firebase_messaging

### Android Native
- **Language:** Kotlin
- **Services:** Foreground Service
- **Audio:** MediaPlayer with AudioAttributes
- **Notifications:** NotificationCompat, NotificationChannel
- **IPC:** MethodChannel (Flutter ↔ Android)

### iOS Native
- **Language:** Swift
- **Notifications:** UNUserNotificationCenter
- **Audio:** System notification sounds
- **Firebase:** FirebaseMessaging

### Backend (Your Implementation)
- Should handle:
  - Resident registration (POST /api/residents)
  - Truck GPS tracking
  - Geofencing calculations
  - FCM notification sending

### Firebase
- **Firebase Cloud Messaging (FCM)**
  - Push notifications
  - Background message handling
  - Token management
- **Firebase Console**
  - Project configuration
  - Cloud Messaging API

## Security Considerations

```
┌─────────────────────────────────────────────────────────────┐
│                    Security Layers                           │
└─────────────────────────────────────────────────────────────┘

1. Authentication
   ├─ Current: Demo (username == password)
   └─ TODO: JWT, OAuth, or Firebase Auth

2. Data Transmission
   ├─ Use HTTPS for all API calls
   └─ Validate SSL certificates

3. Permissions
   ├─ Request only needed permissions
   ├─ Location: when in use / always
   ├─ Notifications: at runtime
   └─ Foreground service: declared in manifest

4. FCM Tokens
   ├─ Store securely on backend
   ├─ Refresh when needed
   └─ Delete on logout

5. User Data
   ├─ Encrypt sensitive data
   ├─ Follow GDPR/privacy regulations
   └─ Secure storage on device
```

## Performance Considerations

```
┌─────────────────────────────────────────────────────────────┐
│                Performance Optimizations                     │
└─────────────────────────────────────────────────────────────┘

1. Battery
   ├─ Foreground service runs only during alert (3 min max)
   ├─ GPS used only during registration
   └─ FCM handles background messaging efficiently

2. Network
   ├─ Minimal API calls
   ├─ Compress data if needed
   └─ Handle offline gracefully

3. Storage
   ├─ Small app size
   ├─ Sound files in assets (compressed)
   └─ Minimal local storage

4. Audio
   ├─ Preload sound file
   ├─ Use appropriate audio attributes
   └─ Release MediaPlayer when done
```

---

**Note:** This architecture is designed for scalability and can be extended with additional features like notification history, multiple alert tones, scheduling, etc.
