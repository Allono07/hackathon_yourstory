const database = require('../config/database');

/**
 * Alert Service - handles proximity alerts
 */
class AlertService {
  constructor(db) {
    this.db = db;
  }

  /**
   * Get recent alerts
   */
  async getRecentAlerts(limit = 20) {
    const result = await this.db.query(
      `SELECT 
        pa.id,
        pa.driver_id,
        d.name as driver_name,
        pa.checkpoint_id,
        c.name as checkpoint_name,
        c.latitude as checkpoint_latitude,
        c.longitude as checkpoint_longitude,
        pa.distance,
        pa.alerted_at
       FROM proximity_alerts pa
       JOIN drivers d ON pa.driver_id = d.id
       JOIN checkpoints c ON pa.checkpoint_id = c.id
       ORDER BY pa.alerted_at DESC
       LIMIT $1`,
      [limit]
    );

    return result.rows;
  }

  /**
   * Get alerts for a specific driver
   */
  async getAlertsByDriver(driverId, limit = 20) {
    const result = await this.db.query(
      `SELECT 
        pa.id,
        pa.driver_id,
        pa.checkpoint_id,
        c.name as checkpoint_name,
        c.latitude as checkpoint_latitude,
        c.longitude as checkpoint_longitude,
        pa.distance,
        pa.alerted_at
       FROM proximity_alerts pa
       JOIN checkpoints c ON pa.checkpoint_id = c.id
       WHERE pa.driver_id = $1
       ORDER BY pa.alerted_at DESC
       LIMIT $2`,
      [driverId, limit]
    );

    return result.rows;
  }

  /**
   * Get alerts for a specific checkpoint
   */
  async getAlertsByCheckpoint(checkpointId, limit = 20) {
    const result = await this.db.query(
      `SELECT 
        pa.id,
        pa.driver_id,
        d.name as driver_name,
        pa.checkpoint_id,
        pa.distance,
        pa.alerted_at
       FROM proximity_alerts pa
       JOIN drivers d ON pa.driver_id = d.id
       WHERE pa.checkpoint_id = $1
       ORDER BY pa.alerted_at DESC
       LIMIT $2`,
      [checkpointId, limit]
    );

    return result.rows;
  }

  /**
   * Delete a specific alert by ID
   */
  async deleteAlert(alertId) {
    const result = await this.db.query(
      'DELETE FROM proximity_alerts WHERE id = $1 RETURNING id',
      [alertId]
    );

    return result.rowCount > 0;
  }

  /**
   * Delete all alerts
   */
  async deleteAllAlerts() {
    const result = await this.db.query(
      'DELETE FROM proximity_alerts RETURNING id'
    );

    return result.rowCount;
  }

  /**
   * Delete alerts older than a specified date
   */
  async deleteOldAlerts(daysOld = 7) {
    const result = await this.db.query(
      `DELETE FROM proximity_alerts 
       WHERE alerted_at < NOW() - INTERVAL '${daysOld} days'
       RETURNING id`
    );

    return result.rowCount;
  }
}

module.exports = new AlertService(database);
