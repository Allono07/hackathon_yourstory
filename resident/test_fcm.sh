#!/bin/bash

# FCM Test Script - Data-Only Notification (Using FCM HTTP v1 API)
# This sends a data-only message that will trigger onMessageReceived() in ALL app states

echo "=========================================="
echo "🧪 FCM Data-Only Notification Test (V1 API)"
echo "=========================================="
echo ""

# Get FCM token from user
read -p "Enter your FCM token from the app: " FCM_TOKEN

if [ -z "$FCM_TOKEN" ]; then
    echo "❌ Error: FCM token is required!"
    exit 1
fi

# Get Firebase Project ID
echo ""
echo "📝 You need your Firebase Project ID from:"
echo "   Firebase Console → Project Settings → General → Project ID"
echo ""
read -p "Enter your Firebase Project ID: " PROJECT_ID

if [ -z "$PROJECT_ID" ]; then
    echo "❌ Error: Project ID is required!"
    exit 1
fi

# Get Service Account JSON path
echo ""
echo "📝 You need a Service Account JSON file:"
echo "   Firebase Console → Project Settings → Service Accounts"
echo "   → Generate New Private Key → Download JSON"
echo ""
read -p "Enter the FULL PATH to your service account JSON file: " SERVICE_ACCOUNT_PATH

if [ -z "$SERVICE_ACCOUNT_PATH" ] || [ ! -f "$SERVICE_ACCOUNT_PATH" ]; then
    echo "❌ Error: Service account JSON file not found!"
    exit 1
fi

echo ""
echo "=========================================="
echo "🔐 Getting OAuth 2.0 Access Token..."
echo "=========================================="

# Get OAuth token using gcloud (if available) or python
if command -v gcloud &> /dev/null; then
    # Use gcloud if available
    gcloud auth activate-service-account --key-file="$SERVICE_ACCOUNT_PATH" 2>/dev/null
    ACCESS_TOKEN=$(gcloud auth print-access-token 2>/dev/null)
else
    # Use Python to get access token
    ACCESS_TOKEN=$(python3 - <<EOF
import json
import jwt
import time
import requests

# Read service account
with open('$SERVICE_ACCOUNT_PATH', 'r') as f:
    sa = json.load(f)

# Create JWT
now = int(time.time())
payload = {
    'iss': sa['client_email'],
    'sub': sa['client_email'],
    'aud': 'https://oauth2.googleapis.com/token',
    'iat': now,
    'exp': now + 3600,
    'scope': 'https://www.googleapis.com/auth/firebase.messaging'
}

# Sign JWT
token = jwt.encode(payload, sa['private_key'], algorithm='RS256')

# Exchange for access token
response = requests.post('https://oauth2.googleapis.com/token', data={
    'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    'assertion': token
})

print(response.json()['access_token'])
EOF
)
fi

if [ -z "$ACCESS_TOKEN" ]; then
    echo "❌ Error getting access token!"
    echo ""
    echo "Please install required Python packages:"
    echo "   pip3 install PyJWT requests cryptography"
    exit 1
fi

echo "✅ Access token obtained"
echo ""
echo "=========================================="
echo "📤 Sending DATA-ONLY notification..."
echo "   To: ${FCM_TOKEN:0:20}..."
echo "   Type: Data-only (no notification field)"
echo "=========================================="
echo ""

# Send the notification using FCM HTTP v1 API
RESPONSE=$(curl -s -X POST \
  "https://fcm.googleapis.com/v1/projects/$PROJECT_ID/messages:send" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
    \"message\": {
      \"token\": \"$FCM_TOKEN\",
      \"data\": {
        \"title\": \"Waste Collection Alert\",
        \"body\": \"Waste collection vehicle is 150m away\",
        \"checkpointId\": \"CP001\",
        \"driverId\": \"DRV123\",
        \"distance\": \"150\",
        \"timestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"
      },
      \"android\": {
        \"priority\": \"high\"
      }
    }
  }")

echo "📥 FCM Response:"
echo "$RESPONSE" | python3 -m json.tool 2>/dev/null || echo "$RESPONSE"
echo ""

# Check if successful
if echo "$RESPONSE" | grep -q "\"name\""; then
    echo "=========================================="
    echo "✅ Notification sent successfully!"
    echo "=========================================="
    echo ""
    echo "🔍 Now check your device:"
    echo "   1. Sound should play (even if app is killed)"
    echo "   2. Check logcat: adb logcat | grep MyFCMService"
    echo ""
    echo "Expected logs:"
    echo "   MyFCMService: 📨 Message received in MyFirebaseMessagingService"
    echo "   MyFCMService: ✅ No notification field (data-only message - GOOD for background)"
    echo "   MyFCMService: 🚛 TRUCK ALERT DETECTED!"
    echo "   AlertService: ⚡ AlertService.onStartCommand() called"
    echo ""
else
    echo "=========================================="
    echo "❌ Error sending notification!"
    echo "=========================================="
    echo ""
    echo "Common issues:"
    echo "   1. Wrong Project ID"
    echo "   2. Service account doesn't have FCM permissions"
    echo "   3. Wrong FCM Token"
    echo ""
    echo "Check Firebase Console → Cloud Messaging to verify project setup"
fi

echo ""
