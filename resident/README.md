# Waste Collection Alert App - Resident Application

A Flutter application that receives Firebase Cloud Messaging (FCM) notifications and plays loud alert sounds when a waste collection truck is nearby.

## Features

### 🔐 Authentication (Judge Demo Access)
- Phone + OTP login across Resident App and Web `/resident/`.
- **Judge Demo Credentials:** Phone `1234567890` (or `+911234567890`), OTP `1122` (auto-linked to assigned Rider ID `KA123`, Vehicle Number Plate `KA123`, street `2nd Cross, Bharathi Layout, SG Palya`).

### 📍 Location Registration
- GPS location fetching with permission handling
- Complete resident information form:
  - Resident ID
  - Full Name
  - Street Address
  - Lane Number
  - Cross Number/Block
  - Pincode
- Automatic latitude/longitude detection
- API endpoint configuration
- Data submission to backend server

### 🚨 Alert System

#### Android
- **Foreground Service** that runs even when app is backgrounded
- **Loops loud sound** (`truck_alert.mp3`) for **3 minutes**
- **High-priority notification** with dismiss action
- Uses `MediaPlayer` with `USAGE_ALARM` audio attributes
- Notification channel with `PRIORITY_HIGH` and `CATEGORY_ALARM`
- Auto-stops after timeout or when dismissed

#### iOS
- **30-second loud sound** (`truck_alert.wav`) as push notification payload
- Critical alerts support for iOS 12+
- Sound configured in FCM notification payload
- Foreground notification presentation

### 🔔 Firebase Cloud Messaging
- FCM token display
- Background message handling
- Foreground message handling
- Data messages support

## Project Structure

```
lib/
├── main.dart                                 # App entry, Firebase init, FCM setup
├── screens/
    ├── login_screen.dart                    # Authentication screen
    ├── home_screen.dart                     # Home dashboard
    └── location_registration_screen.dart    # Location form

android/
└── app/src/main/kotlin/com/example/resident_app/
    ├── MainActivity.kt                      # MethodChannel handler
    └── AlertService.kt                      # Foreground service for alerts

ios/
└── Runner/
    ├── AppDelegate.swift                    # Firebase & notification setup
    └── Info.plist                          # Permissions & configurations

assets/
└── sounds/
    ├── truck_alert.mp3                      # Android alert sound (loops)
    └── truck_alert.wav                      # iOS alert sound (30 sec)
```

## Setup Instructions

### 1. Prerequisites
- Flutter SDK (3.9.2 or higher)
- Android Studio / Xcode
- Firebase account
- Sound files (truck_alert.mp3 and truck_alert.wav)

### 2. Install Dependencies
```bash
cd resident_app
flutter pub get
```

### 3. Firebase Setup
Follow instructions in [FIREBASE_SETUP.md](./FIREBASE_SETUP.md):
- Create Firebase project
- Add Android app (download `google-services.json`)
- Add iOS app (download `GoogleService-Info.plist`)
- Enable Cloud Messaging

### 4. Add Sound Files
Place loud alarm sounds in `assets/sounds/`:
- `truck_alert.mp3` - For Android (will loop)
- `truck_alert.wav` - For iOS (30 seconds max)

Recommended sources:
- [Freesound.org](https://freesound.org/) - Free sound effects
- [Mixkit.co](https://mixkit.co/free-sound-effects/alarm/) - Free alarm sounds

### 5. Update API Endpoint
In `location_registration_screen.dart`, update the default endpoint or provide it at runtime.

### 6. Run the App
```bash
# Android
flutter run

# iOS
flutter run -d ios
```

## Usage

### Login
1. Launch app
2. Enter same value for username and password (demo auth)
3. Tap LOGIN

### Register Location
1. From home screen, tap "Register Location"
2. Tap "Get Current Location" button
3. Grant location permission
4. Fill in personal and address details
5. Verify API endpoint
6. Tap REGISTER

## API Integration

### Resident Registration Endpoint

**POST** `/api/residents`

**Request Body:**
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

## See FIREBASE_SETUP.md for complete setup and testing instructions.
