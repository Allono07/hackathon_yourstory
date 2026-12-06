#!/bin/bash

# Real-time notification log viewer
# This script provides a live, formatted view of notification logs

LOG_DATE=$(date +%Y-%m-%d)
LOG_FILE="logs/notifications-${LOG_DATE}.log"

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

echo "📊 Real-time Notification Log Viewer"
echo "===================================="
echo "Log file: $LOG_FILE"
echo "Press Ctrl+C to exit"
echo ""

# Check if log file exists
if [ ! -f "$LOG_FILE" ]; then
    echo "⚠️  Log file not found. Waiting for notifications..."
    echo "   The file will be created automatically when the first notification is sent."
    echo ""
fi

# Create logs directory if it doesn't exist
mkdir -p logs

# Follow the log file and format each line
tail -f "$LOG_FILE" 2>/dev/null | while read -r line; do
    if [ -z "$line" ]; then
        continue
    fi
    
    # Parse JSON
    TYPE=$(echo "$line" | jq -r '.type // "unknown"')
    TIMESTAMP=$(echo "$line" | jq -r '.timestamp // "N/A"')
    
    # Format timestamp
    TIME_ONLY=$(echo "$TIMESTAMP" | cut -d'T' -f2 | cut -d'.' -f1)
    
    echo ""
    echo -e "${CYAN}[$TIME_ONLY]${NC} Type: ${BLUE}$TYPE${NC}"
    
    case "$TYPE" in
        "notification_attempt")
            SUCCESS=$(echo "$line" | jq -r '.result.success')
            RESIDENT_NAME=$(echo "$line" | jq -r '.resident.name // "Unknown"')
            DRIVER_NAME=$(echo "$line" | jq -r '.driver.name // "Unknown"')
            DISTANCE=$(echo "$line" | jq -r '.proximity.distance // "N/A"')
            STREET=$(echo "$line" | jq -r '.proximity.street // "N/A"')
            NOTIF_TYPE=$(echo "$line" | jq -r '.notification.type // "N/A"')
            
            if [ "$SUCCESS" = "true" ]; then
                echo -e "  ${GREEN}✓ SUCCESS${NC}"
            else
                ERROR=$(echo "$line" | jq -r '.result.error // "Unknown error"')
                echo -e "  ${RED}✗ FAILED: $ERROR${NC}"
            fi
            
            echo "  Driver: $DRIVER_NAME"
            echo "  Resident: $RESIDENT_NAME"
            echo "  Distance: $DISTANCE"
            echo "  Street: $STREET"
            echo "  Type: $NOTIF_TYPE"
            ;;
            
        "batch_notification")
            DRIVER_NAME=$(echo "$line" | jq -r '.driver.name // "Unknown"')
            TOTAL=$(echo "$line" | jq -r '.summary.totalResidents // 0')
            NOTIFIED=$(echo "$line" | jq -r '.summary.notifiedCount // 0')
            SKIPPED=$(echo "$line" | jq -r '.summary.skippedCooldown // 0')
            STREET=$(echo "$line" | jq -r '.notification.street // "N/A"')
            
            echo -e "  ${YELLOW}📦 BATCH NOTIFICATION${NC}"
            echo "  Driver: $DRIVER_NAME"
            echo "  Street: $STREET"
            echo "  Total residents: $TOTAL"
            echo -e "  ${GREEN}Notified: $NOTIFIED${NC}"
            echo -e "  ${YELLOW}Skipped (cooldown): $SKIPPED${NC}"
            ;;
            
        "cooldown_skip")
            RESIDENT_NAME=$(echo "$line" | jq -r '.resident.name // "Unknown"')
            REMAINING=$(echo "$line" | jq -r '.cooldown.remainingSeconds // 0')
            
            echo -e "  ${YELLOW}⏳ COOLDOWN SKIP${NC}"
            echo "  Resident: $RESIDENT_NAME"
            echo "  Remaining: ${REMAINING}s"
            ;;
            
        "fcm_token_update")
            RESIDENT_NAME=$(echo "$line" | jq -r '.resident.name // "Unknown"')
            SUCCESS=$(echo "$line" | jq -r '.result.success')
            
            if [ "$SUCCESS" = "true" ]; then
                echo -e "  ${GREEN}✓ FCM TOKEN UPDATED${NC}"
            else
                echo -e "  ${RED}✗ FCM TOKEN UPDATE FAILED${NC}"
            fi
            echo "  Resident: $RESIDENT_NAME"
            ;;
            
        *)
            echo "$line" | jq '.'
            ;;
    esac
    
    echo "---"
done
