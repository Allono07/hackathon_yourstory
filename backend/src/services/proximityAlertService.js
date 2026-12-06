const database = require('../config/database');
const notificationService = require('./notificationService');

class ProximityAlertService {
  constructor(db) {
    this.db = db;
  }

  /**
   * Check if driver is near any checkpoints and create alerts
   */
  async checkProximity(driverId, latitude, longitude) {
    try {
      const driverLocation = `ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)`;
      
      // Find nearby checkpoints and calculate distance
      const result = await this.db.query(`
        SELECT 
          c.id,
          c.name,
          c.radius,
          ST_Distance(
            c.location::geography,
            ${driverLocation}::geography
          ) as distance
        FROM checkpoints c
        WHERE ST_DWithin(
          c.location::geography,
          ${driverLocation}::geography,
          30  -- Fixed 30 meters radius
        )
      `);

      // Process each nearby checkpoint
      for (const checkpoint of result.rows) {
        // Create proximity alert record
        await this.createAlert(driverId, checkpoint.id, checkpoint.distance);
        
        // Send notifications to nearby residents
        await notificationService.notifyNearbyResidents(
          checkpoint.id,
          driverId,
          checkpoint.distance
        );

        console.log(`🚨 ALERT: Driver ${driverId} is ${Math.round(checkpoint.distance)}m from ${checkpoint.name}`);
      }

      return result.rows;
    } catch (error) {
      console.error('Error checking proximity:', error);
      throw error;
    }
  }

  /**
   * Create a proximity alert record
   */
  async createAlert(driverId, checkpointId, distance) {
    try {
      await this.db.query(`
        INSERT INTO proximity_alerts (driver_id, checkpoint_id, distance, alerted_at)
        VALUES ($1, $2, $3, NOW())
      `, [driverId, checkpointId, distance]);
    } catch (error) {
      console.error('Error creating proximity alert:', error);
      throw error;
    }
  }
}

module.exports = new ProximityAlertService(database);