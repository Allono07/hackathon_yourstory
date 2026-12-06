const database = require('../config/database');
const reverseGeocodingService = require('./reverseGeocodingService');
const notificationService = require('./notificationService');
const notificationLogger = require('../utils/notificationLogger');

/**
 * Geocoded Proximity Alert Service
 * Uses reverse geocoding to find and notify residents in the same street/area
 */
class GeocodedProximityAlertService {
  constructor(db) {
    this.db = db;
    this.driverLocationCache = new Map(); // Cache last geocoded location per driver
  }

  /**
   * Check driver location and notify nearby residents based on geocoded address
   */
  async checkProximityByGeocode(driverId, latitude, longitude) {
    try {
      console.log(`\n📍 Geocoded proximity check for driver ${driverId}`);
      
      // 1. Reverse geocode driver's location
      const driverAddress = await reverseGeocodingService.reverseGeocode(latitude, longitude);
      
      if (!driverAddress) {
        console.log('⚠️  Could not geocode driver location');
        return [];
      }

      // 2. Get street identifier for matching
      const streetIdentifier = reverseGeocodingService.getStreetIdentifier(driverAddress);
      console.log(`🛣️  Driver street: ${streetIdentifier}`);

      // 3. Find residents within radius AND check if they should be notified
      const nearbyResidents = await this.findNearbyResidents(
        latitude, 
        longitude, 
        driverAddress,
        streetIdentifier
      );

      console.log(`👥 Found ${nearbyResidents.length} residents in area`);

      // 4. Send notifications to nearby residents
      if (nearbyResidents.length > 0) {
        await this.notifyResidents(nearbyResidents, driverId, driverAddress);
      }

      // 5. Cache this location
      this.driverLocationCache.set(driverId, {
        address: driverAddress,
        timestamp: Date.now()
      });

      return [{
        street: driverAddress.street,
        area: driverAddress.extra?.neighbourhood || driverAddress.city,
        residentsNotified: nearbyResidents.length
      }];

    } catch (error) {
      console.error('Error in geocoded proximity check:', error);
      throw error;
    }
  }

  /**
   * Find residents near the driver's location
   */
  async findNearbyResidents(latitude, longitude, driverAddress, streetIdentifier) {
    // Find residents within 100 meters
    const result = await this.db.query(
      `SELECT 
        id, 
        name, 
        latitude, 
        longitude,
        street,
        lane_number,
        cross_number,
        fcm_token,
        notification_preference,
        ST_Distance(
          location::geography,
          ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
        ) as distance
       FROM residents
       WHERE ST_DWithin(
         location::geography,
         ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography,
         100  -- 100 meters radius
       )`,
      [latitude, longitude]
    );

    // Filter residents by street match
    const matchingResidents = result.rows.filter(resident => {
      // Check if resident has similar street information
      const residentStreet = resident.street?.toLowerCase() || '';
      
      // Match if street names are similar
      if (residentStreet && streetIdentifier.includes(residentStreet)) {
        return true;
      }
      
      // Or if resident is very close (within 50 meters)
      if (resident.distance <= 50) {
        return true;
      }

      return false;
    });

    return matchingResidents;
  }

  /**
   * Send notifications to residents
   */
  async notifyResidents(residents, driverId, driverAddress) {
    // Get driver details
    const driverResult = await this.db.query(
      'SELECT name FROM drivers WHERE id = $1',
      [driverId]
    );
    const driverName = driverResult.rows[0]?.name;

    const message = {
      data: {
        type: 'waste_collection_street_alert',
        title: 'Waste Collection Vehicle Nearby',
        body: `Waste collection vehicle is on ${driverAddress.street || 'your street'}`,
        street: driverAddress.street || '',
        area: driverAddress.extra?.neighbourhood || driverAddress.city || '',
        driverId: driverId.toString(),
        timestamp: new Date().toISOString()
      }
    };

    console.log(`📤 Sending notifications about street: ${driverAddress.street}`);

    let notifiedCount = 0;
    let skippedCooldown = 0;
    const errors = [];

    for (const resident of residents) {
      // Check cooldown
      const lastNotified = notificationService.notificationCooldown.get(resident.id);
      if (lastNotified) {
        const minutesSince = (Date.now() - lastNotified) / (1000 * 60);
        if (minutesSince < notificationService.COOLDOWN_MINUTES) {
          const cooldownRemaining = (notificationService.COOLDOWN_MINUTES * 60 * 1000) - (Date.now() - lastNotified);
          console.log(`⏳ Skipping ${resident.id} - cooldown active`);
          skippedCooldown++;

          // Log cooldown skip
          notificationLogger.logCooldownSkip({
            residentId: resident.id,
            residentName: resident.name,
            lastNotifiedAt: new Date(lastNotified).toISOString(),
            cooldownRemaining
          });

          continue;
        }
      }

      try {
        await notificationService.db.query(
          `INSERT INTO proximity_alerts (driver_id, checkpoint_id, distance, alerted_at)
           VALUES ($1, NULL, $2, NOW())`,
          [driverId, resident.distance]
        );

        // Determine notification method
        const preference = resident.notification_preference || 'push';
        const shouldPush = (preference === 'push' || preference === 'both') && resident.fcm_token;
        const shouldCall = (preference === 'call' || preference === 'both');

        if (shouldPush) {
          const firebase = require('../config/firebase');
          await firebase.messaging().send({
            ...message,
            token: resident.fcm_token
          });
        }

        if (shouldCall) {
          await notificationService.makeAutomatedCall(resident.id, resident.distance);
        }

        if (shouldPush || shouldCall) {
          // Update cooldown
          notificationService.notificationCooldown.set(resident.id, Date.now());
          notifiedCount++;
          console.log(`✅ Notified ${resident.name} (${resident.id}) [${preference}]`);

          // Log successful notification
          notificationLogger.logNotificationAttempt({
            driverId,
            driverName,
            residentId: resident.id,
            residentName: resident.name,
            residentLocation: {
              latitude: resident.latitude,
              longitude: resident.longitude
            },
            distance: resident.distance,
            street: driverAddress.street,
            area: driverAddress.extra?.neighbourhood || driverAddress.city,
            notificationType: 'geocode',
            fcmToken: resident.fcm_token,
            success: true,
            cooldownActive: false,
            payload: { ...message.data, preference }
          });
        } else {
           console.log(`⚠️ Skipped ${resident.id}: No valid notification method (Pref: ${preference})`);
        }
      } catch (error) {
        console.error(`❌ Error notifying ${resident.id}:`, error.message);
        
        errors.push({
          residentId: resident.id,
          residentName: resident.name,
          error: error.message
        });

        // Log failed notification
        notificationLogger.logNotificationAttempt({
          driverId,
          driverName,
          residentId: resident.id,
          residentName: resident.name,
          residentLocation: {
            latitude: resident.latitude,
            longitude: resident.longitude
          },
          distance: resident.distance,
          street: driverAddress.street,
          area: driverAddress.extra?.neighbourhood || driverAddress.city,
          notificationType: 'geocode',
          fcmToken: resident.fcm_token,
          success: false,
          cooldownActive: false,
          error,
          payload: message.data
        });
      }
    }

    // Log batch notification summary
    notificationLogger.logBatchNotification({
      driverId,
      driverName,
      notificationType: 'geocode',
      street: driverAddress.street,
      area: driverAddress.extra?.neighbourhood || driverAddress.city,
      totalResidents: residents.length,
      notifiedCount,
      skippedCooldown,
      errors
    });
  }
}

module.exports = new GeocodedProximityAlertService(database);
