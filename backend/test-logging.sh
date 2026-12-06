#!/bin/bash

# Test script for notification logging system
# Run this to test the notification logging functionality

echo "🧪 Notification Logging Test Suite"
echo "=================================="
echo ""

# Colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

BASE_URL="http://localhost:3000"

# Function to print section header
print_section() {
    echo ""
    echo -e "${BLUE}▶ $1${NC}"
    echo "-----------------------------------"
}

# Function to print success
print_success() {
    echo -e "${GREEN}✓ $1${NC}"
}

# Function to print info
print_info() {
    echo -e "${YELLOW}ℹ $1${NC}"
}

# Check if server is running
print_section "Checking Server Status"
if curl -s "${BASE_URL}/health" > /dev/null; then
    print_success "Server is running"
else
    echo "❌ Server is not running! Please start the server first."
    exit 1
fi

# Test 1: Send a location update to trigger notifications
print_section "Test 1: Sending Driver Location Update"
print_info "This will trigger proximity checks and notifications..."

RESPONSE=$(curl -s -X POST "${BASE_URL}/api/location/update" \
  -H "Content-Type: application/json" \
  -d '{
    "driverId": 1,
    "latitude": 12.9716,
    "longitude": 77.5946,
    "speed": 25,
    "heading": 180
  }')

echo "$RESPONSE" | jq '.' 2>/dev/null || echo "$RESPONSE"
print_success "Location update sent"

# Wait a moment for logs to be written
sleep 2

# Test 2: Check if log file was created
print_section "Test 2: Checking Log File"
LOG_DATE=$(date +%Y-%m-%d)
LOG_FILE="logs/notifications-${LOG_DATE}.log"

if [ -f "$LOG_FILE" ]; then
    print_success "Log file exists: $LOG_FILE"
    LINE_COUNT=$(wc -l < "$LOG_FILE")
    print_info "Total log entries: $LINE_COUNT"
    
    echo ""
    echo "Last 3 log entries:"
    tail -n 3 "$LOG_FILE" | jq '.' 2>/dev/null
else
    echo "⚠️  No log file found yet. This might be the first run."
fi

# Test 3: Get notification summary
print_section "Test 3: Fetching Notification Summary"
curl -s "${BASE_URL}/api/notification-logs/summary" | jq '.'
print_success "Summary retrieved"

# Test 4: Get all logs for today
print_section "Test 4: Fetching All Today's Logs"
LOG_COUNT=$(curl -s "${BASE_URL}/api/notification-logs/today" | jq '.count')
print_info "Total logs today: $LOG_COUNT"

# Test 5: Get logs by type
print_section "Test 5: Fetching Geocode Notifications"
GEOCODE_COUNT=$(curl -s "${BASE_URL}/api/notification-logs/type/geocode" | jq '.count')
print_info "Geocode notifications: $GEOCODE_COUNT"

print_section "Test 6: Fetching Checkpoint Notifications"
CHECKPOINT_COUNT=$(curl -s "${BASE_URL}/api/notification-logs/type/checkpoint" | jq '.count')
print_info "Checkpoint notifications: $CHECKPOINT_COUNT"

# Test 7: Show log statistics
print_section "Test 7: Log Statistics"
if [ -f "$LOG_FILE" ]; then
    echo "Notification Attempts:"
    cat "$LOG_FILE" | jq -r 'select(.type == "notification_attempt")' | wc -l | xargs echo "  Total:"
    
    cat "$LOG_FILE" | jq -r 'select(.type == "notification_attempt" and .result.success == true)' | wc -l | xargs echo "  Successful:"
    
    cat "$LOG_FILE" | jq -r 'select(.type == "notification_attempt" and .result.success == false)' | wc -l | xargs echo "  Failed:"
    
    echo ""
    echo "Cooldown Skips:"
    cat "$LOG_FILE" | jq -r 'select(.type == "cooldown_skip")' | wc -l | xargs echo "  Total:"
    
    echo ""
    echo "Unique Streets Notified:"
    cat "$LOG_FILE" | jq -r 'select(.proximity.street) | .proximity.street' | sort -u | head -5
fi

# Test 8: Test with another location (for cooldown testing)
print_section "Test 8: Testing Cooldown (sending another update immediately)"
print_info "This should trigger cooldown skips..."

curl -s -X POST "${BASE_URL}/api/location/update" \
  -H "Content-Type: application/json" \
  -d '{
    "driverId": 1,
    "latitude": 12.9717,
    "longitude": 77.5947,
    "speed": 30,
    "heading": 185
  }' > /dev/null

sleep 2

print_success "Second location update sent"

# Show updated cooldown stats
if [ -f "$LOG_FILE" ]; then
    COOLDOWN_COUNT=$(cat "$LOG_FILE" | jq -r 'select(.type == "cooldown_skip")' | wc -l)
    print_info "Total cooldown skips: $COOLDOWN_COUNT"
fi

# Summary
print_section "Test Complete! 🎉"
echo ""
echo "Summary:"
echo "  - Log file: $LOG_FILE"
echo "  - Total log entries: $(wc -l < "$LOG_FILE" 2>/dev/null || echo "0")"
echo "  - API endpoints tested: ✓"
echo ""
echo "Next Steps:"
echo "  1. View logs in real-time:"
echo "     tail -f $LOG_FILE | jq '.'"
echo ""
echo "  2. View summary:"
echo "     curl ${BASE_URL}/api/notification-logs/summary | jq '.'"
echo ""
echo "  3. Check specific resident (e.g., ID 1):"
echo "     curl ${BASE_URL}/api/notification-logs/resident/1 | jq '.'"
echo ""

