# FCM Integration Guide - Updated

## Backend Notification Payload Format

Your backend should send notifications in this format:

### Example FCM Notification Payload

```json
{
  "to": "resident_fcm_token",
  "notification": {
    "title": "Waste Collection Update",
    "body": "Waste collection vehicle is 25m away from [Checkpoint Name]"
  },
  "data": {
    "checkpointId": "123",
    "driverId": "456",
    "distance": "25",
    "timestamp": "2025-10-27T10:30:00Z"
  },
  "priority": "high"
}
```

### Sending via curl

```bash
curl -X POST https://fcm.googleapis.com/fcm/send \
  -H "Authorization: key=YOUR_SERVER_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "DEVICE_FCM_TOKEN",
    "notification": {
      "title": "Waste Collection Update",
      "body": "Waste collection vehicle is 25m away from Main Street"
    },
    "data": {
      "checkpointId": "CP001",
      "driverId": "D456",
      "distance": "25",
      "timestamp": "2025-10-27T10:30:00Z"
    },
    "priority": "high"
  }'
```

## FCM Token Management

### How It Works

1. **Token Generation**
   - App generates FCM token on first launch
   - Token is saved locally in SharedPreferences
   - Token is displayed in the app (Home Screen → FCM Token button)

2. **Token Sent to Backend**
   - **Automatically sent** after user registers their location
   - Sent to: `POST {apiEndpoint}/{userId}/fcm-token`
   - Also sent when token is refreshed by Firebase

3. **Token Update Endpoint**

Your backend should have this endpoint:

```
POST /api/residents/{userId}/fcm-token
Content-Type: application/json

{
  "fcmToken": "your-token-from-flutter-console"
}
```

### Example Backend Implementation (Node.js/Express)

```javascript
// Update resident's FCM token
app.post('/api/residents/:userId/fcm-token', async (req, res) => {
  try {
    const { userId } = req.params;
    const { fcmToken } = req.body;

    if (!fcmToken) {
      return res.status(400).json({
        success: false,
        message: 'FCM token is required'
      });
    }

    // Find and update the resident
    const resident = await Resident.findOneAndUpdate(
      { id: userId },
      { fcmToken: fcmToken, updatedAt: new Date() },
      { new: true }
    );

    if (!resident) {
      return res.status(404).json({
        success: false,
        message: 'Resident not found'
      });
    }

    console.log(`✅ FCM token updated for resident: ${userId}`);

    res.json({
      success: true,
      message: 'FCM token updated successfully',
      data: {
        userId: resident.id,
        name: resident.name,
        fcmToken: resident.fcmToken
      }
    });

  } catch (error) {
    console.error('Error updating FCM token:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
});
```

### Testing Token Update

```bash
# After user registers in the app, test the token endpoint
curl -X POST 'http://localhost:3000/api/residents/R1001/fcm-token' \
  -H 'Content-Type: application/json' \
  -d '{
    "fcmToken": "eXaMpLe_FcM_ToKeN_fRoM_aPp"
  }'
```

Expected response:
```json
{
  "success": true,
  "message": "FCM token updated successfully",
  "data": {
    "userId": "R1001",
    "name": "John Doe",
    "fcmToken": "eXaMpLe_FcM_ToKeN_fRoM_aPp"
  }
}
```

## App Behavior

### Notification Flow

```
1. User registers location in app
   ↓
2. App sends resident data to backend
   ↓
3. Backend stores resident info
   ↓
4. App automatically sends FCM token to backend
   ↓
5. Backend saves token for that user
   ↓
6. Truck gets near resident's location
   ↓
7. Backend sends FCM notification to that token
   ↓
8. App receives notification
   ↓
9. Alert dialog shows with checkpoint details
   ↓
10. Loud alarm plays for 3 minutes (Android) or 30 sec (iOS)
```

### What the User Sees

**When notification arrives:**

```
┌──────────────────────────────────────┐
│  🚛 Waste Collection Update          │
├──────────────────────────────────────┤
│                                      │
│  Waste collection vehicle is 25m    │
│  away from Main Street               │
│                                      │
│  Distance:      25m away             │
│  Checkpoint ID: CP001                │
│  Driver ID:     D456                 │
│  Time:          10:30                │
│                                      │
│            [DISMISS ALERT]           │
└──────────────────────────────────────┘
```

## Data Fields

### Required Fields

| Field | Type | Description | Example |
|-------|------|-------------|---------|
| `checkpointId` | string | Unique checkpoint identifier | "CP001" |
| `driverId` | string | Driver identifier | "D456" |
| `distance` | string | Distance in meters | "25" |
| `timestamp` | string | ISO 8601 timestamp | "2025-10-27T10:30:00Z" |

### Notification Fields

| Field | Type | Description | Example |
|-------|------|-------------|---------|
| `title` | string | Notification title | "Waste Collection Update" |
| `body` | string | Notification message | "Vehicle is 25m away..." |

## Backend Integration Checklist

- [ ] Create FCM token update endpoint: `POST /api/residents/{userId}/fcm-token`
- [ ] Store FCM tokens in database with resident records
- [ ] Implement geofencing to detect when truck is near residents
- [ ] Send FCM notifications when truck enters resident's area
- [ ] Include all required data fields in payload
- [ ] Handle token refresh/updates
- [ ] Test notification delivery

## Testing End-to-End

### 1. Register User in App
```
1. Open app
2. Login
3. Go to "Register Location"
4. Fill in form with userId: "R1001"
5. Submit
```

### 2. Verify Token Was Sent
Check backend logs for:
```
✅ FCM token updated for resident: R1001
```

### 3. Get FCM Token from App
```
1. Go to Home screen
2. Tap "FCM Token"
3. Copy the token
```

### 4. Send Test Notification
```bash
curl -X POST https://fcm.googleapis.com/fcm/send \
  -H "Authorization: key=YOUR_SERVER_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "PASTE_YOUR_TOKEN_HERE",
    "notification": {
      "title": "Waste Collection Update",
      "body": "Waste collection vehicle is 25m away from Test Checkpoint"
    },
    "data": {
      "checkpointId": "TEST001",
      "driverId": "TESTDRIVER",
      "distance": "25",
      "timestamp": "2025-10-27T10:30:00Z"
    },
    "priority": "high"
  }'
```

### 5. Verify Alert
- Notification should appear
- Alert dialog should show checkpoint details
- Loud sound should play

## Troubleshooting

### Token Not Sent to Backend

**Check:**
- User has registered their location (userId is saved)
- API endpoint is configured correctly
- Backend endpoint is accessible
- Check app logs for error messages

**Solution:**
```dart
// Manually trigger token send from app
import 'services/fcm_service.dart';
await FCMService.sendTokenToBackend(yourToken);
```

### Notification Not Showing Details

**Check:**
- All required data fields are in payload
- `checkpointId` and `distance` are present
- Data is in `data` section, not just `notification`

### Sound Not Playing

**Android:**
- Check `truck_alert.mp3` exists in assets
- Verify notification permission granted
- Check device volume

**iOS:**
- Check `truck_alert.wav` is in Xcode project
- Verify device not in silent mode
- Sound must be ≤ 30 seconds

## Code Reference

### FCM Service (lib/services/fcm_service.dart)
```dart
// Send token to backend
await FCMService.sendTokenToBackend(fcmToken);

// Get saved token
String? token = await FCMService.getSavedToken();

// Check if user is registered
bool registered = await FCMService.isUserRegistered();
```

### Main App (lib/main.dart)
- Handles background notifications
- Triggers alert service
- Shows alert dialog with checkpoint details
- Auto-sends token when generated/refreshed

### Location Registration (lib/screens/location_registration_screen.dart)
- Saves userId and apiEndpoint
- Automatically sends FCM token after successful registration

---

**Status:** ✅ FCM integration complete with automatic token management
**Updated:** October 27, 2025
