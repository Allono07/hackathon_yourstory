const database = require('../config/database');

/**
 * Checkpoint Service - handles checkpoint management
 */
class CheckpointService {
  constructor(db) {
    this.db = db;
  }

  /**
   * Get all checkpoints
   */
  async getAllCheckpoints() {
    const result = await this.db.query(
      `SELECT id, name, latitude, longitude, radius
       FROM checkpoints
       ORDER BY id`
    );

    return result.rows;
  }

  /**
   * Create a new checkpoint
   */
  async createCheckpoint(checkpointData) {
    const { name, latitude, longitude, radius = 100 } = checkpointData;

    const result = await this.db.query(
      `INSERT INTO checkpoints (name, latitude, longitude, location, radius)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326), $4)
       RETURNING id, name, latitude, longitude, radius`,
      [name, latitude, longitude, radius]
    );

    return result.rows[0];
  }

  /**
   * Get checkpoint by ID
   */
  async getCheckpointById(id) {
    const result = await this.db.query(
      `SELECT id, name, latitude, longitude, radius
       FROM checkpoints
       WHERE id = $1
       LIMIT 1`,
      [id]
    );

    return result.rows[0] || null;
  }

  /**
   * Update checkpoint
   */
  async updateCheckpoint(id, updates) {
    const { name, latitude, longitude, radius } = updates;
    
    const result = await this.db.query(
      `UPDATE checkpoints 
       SET name = COALESCE($2, name),
           latitude = COALESCE($3, latitude),
           longitude = COALESCE($4, longitude),
           location = CASE 
             WHEN $3 IS NOT NULL AND $4 IS NOT NULL 
             THEN ST_SetSRID(ST_MakePoint($4, $3), 4326)
             ELSE location
           END,
           radius = COALESCE($5, radius)
       WHERE id = $1
       RETURNING id, name, latitude, longitude, radius`,
      [id, name, latitude, longitude, radius]
    );

    return result.rows[0] || null;
  }

  /**
   * Delete checkpoint and all related alerts
   */
  async deleteCheckpoint(id) {
    // Begin transaction
    await this.db.query('BEGIN');

    try {
      // First delete related alerts
      await this.db.query(
        'DELETE FROM proximity_alerts WHERE checkpoint_id = $1',
        [id]
      );

      // Then delete the checkpoint
      const result = await this.db.query(
        'DELETE FROM checkpoints WHERE id = $1 RETURNING id',
        [id]
      );

      // Commit transaction
      await this.db.query('COMMIT');

      return result.rowCount > 0;
    } catch (error) {
      // Rollback on error
      await this.db.query('ROLLBACK');
      throw error;
    }
  }
}

module.exports = new CheckpointService(database);
