# Geocoded Proximity Notifications

## Overview
Instead of manually creating checkpoints, the system now uses **reverse geocoding** to automatically detect the driver's street/area and notify residents in the same location.

## How It Works

### 1. **Driver Sends Location**
```
Driver at: 12.932189, 77.608941
```

### 2. **Reverse Geocoding (OpenStreetMap)**
```
📍 Address: "5th Cross, Venkateshwara Layout, Bangalore"
```

### 3. **Find Nearby Residents**
- Search residents within 100m radius
- Match by street name OR very close proximity (<50m)

### 4. **Send Notifications**
```
"Waste collection vehicle is on 5th Cross"
```

## Configuration

Set notification mode in `.env`:

```bash
# Options: 'checkpoint', 'geocode', or 'both'
NOTIFICATION_MODE=geocode
```

### Modes:

- **`checkpoint`**: Only use manual checkpoints (original behavior)
- **`geocode`**: Only use reverse geocoding (street-based)
- **`both`**: Use both methods (recommended for transition)

## Features

✅ **No manual checkpoint creation needed**
✅ **Automatic street detection** via OpenStreetMap Nominatim
✅ **Smart matching**: Residents on same street OR within 50m
✅ **5-minute cooldown** to prevent notification spam
✅ **Fallback to checkpoints** if geocoding fails

## Notification Payload

```json
{
  "data": {
    "type": "waste_collection_street_alert",
    "title": "Waste Collection Vehicle Nearby",
    "body": "Waste collection vehicle is on 5th Cross",
    "street": "5th Cross",
    "area": "Venkateshwara Layout",
    "driverId": "1456",
    "timestamp": "2025-10-28T..."
  }
}
```

## API Response

When driver updates location, you'll get:

```json
{
  "success": true,
  "proximityAlerts": [
    {
      "type": "geocoded",
      "driverId": "1456",
      "street": "5th Cross",
      "area": "Venkateshwara Layout",
      "residentsNotified": 3,
      "latitude": 12.932189,
      "longitude": 77.608941,
      "timestamp": "2025-10-28T..."
    }
  ]
}
```

## Matching Logic

Residents are notified if:
1. **Street match**: Resident's street matches driver's street, OR
2. **Very close**: Resident is within 50 meters of driver

## Benefits

🎯 **Automated**: No need to create checkpoints manually
🎯 **Accurate**: Uses real street names from OSM
🎯 **Flexible**: Works anywhere with OSM data
🎯 **Scalable**: No limit on coverage area
🎯 **Smart**: Filters by actual street proximity

## Testing

```bash
# Send driver location
curl -X POST 'http://localhost:3000/api/location/update' \
  -H 'Content-Type: application/json' \
  -d '{
    "driverId": "1456",
    "latitude": 12.932189,
    "longitude": 77.608941,
    "speed": 20,
    "heading": 90
  }'
```

Watch the logs for:
```
🗺️  Reverse geocoding: 12.932189, 77.608941
✅ Geocoded address: 5th Cross, Venkateshwara Layout...
🛣️  Driver street: 5th cross | venkateshwara layout
👥 Found 3 residents in area
📤 Sending notifications about street: 5th Cross
✅ Notified John Doe (R1001)
```

## Rate Limits

OpenStreetMap Nominatim:
- Max 1 request per second
- Free tier: No API key needed
- Recommended: Add delays for production

## Future Enhancements

- [ ] Cache geocoding results
- [ ] Use paid geocoding service for higher limits
- [ ] Support multiple languages
- [ ] Add neighborhood/colony matching
