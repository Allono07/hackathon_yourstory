const { redisClient, redisPub } = require('../config/redis');
const redisGeoService = require('../services/redisGeoService');
const streamService = require('../services/streamService');
const database = require('../config/database');

const BATCH_SIZE = 100;
const BATCH_TIMEOUT = 5000; // 5 seconds
const PROXIMITY_RADIUS = 50; // 50 meters

class LocationWorker {
  constructor() {
    this.batch = [];
    this.batchTimer = null;
    this.isProcessing = false;
  }

  async start() {
    console.log('Starting Location Worker...');
    
    // Ensure consumer group exists
    await streamService.createGroup('driver:locations', 'location_processors');

    this.processStream();
    this.startBatchProcessor();
  }

  async processStream() {
    while (true) {
      try {
        // Read from stream
        // XREADGROUP GROUP group consumer [COUNT count] [BLOCK milliseconds] STREAMS key [key ...] ID [ID ...]
        const results = await redisClient.xreadgroup(
          'GROUP', 'location_processors', 'worker_1',
          'COUNT', '50',
          'BLOCK', '2000',
          'STREAMS', 'driver:locations', '>'
        );

        if (results) {
          for (const [stream, messages] of results) {
            await Promise.all(messages.map(async ([id, fields]) => {
              // Parse fields (flat array to object)
              const data = {};
              for (let i = 0; i < fields.length; i += 2) {
                data[fields[i]] = fields[i + 1];
              }

              await this.processLocationUpdate(data);
              
              // Acknowledge message
              await redisClient.xack('driver:locations', 'location_processors', id);
            }));
          }
        }
      } catch (error) {
        console.error('Error processing location stream:', error);
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }

  async processLocationUpdate(data) {
    const { driverId, latitude, longitude, speed, heading, timestamp } = data;
    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);

    // Check if event is stale (older than 2 minutes)
    // This prevents sending alerts for old data if the worker is catching up
    const eventTime = new Date(timestamp).getTime();
    const isStale = (Date.now() - eventTime) > 2 * 60 * 1000;

    // Check if driver has explicitly stopped
    const stoppedAt = await redisGeoService.getDriverStoppedAt(driverId);
    const isStopped = stoppedAt && eventTime < parseInt(stoppedAt);

    if (isStale || isStopped) {
      const reason = isStopped ? 'driver stopped' : 'stale event';
      console.log(`Skipping real-time actions: ${reason} (driverId: ${driverId})`);
    } else {
      // 1. Update Redis GEO (Only for fresh data)
      await redisGeoService.updateDriverLocation(driverId, lat, lng);

      // 2. Check Proximity (Residents)
      const nearbyResidents = await redisGeoService.findNearbyResidents(lat, lng, PROXIMITY_RADIUS);
      
      if (nearbyResidents.length > 0) {
        // Push to notification stream
        for (const resident of nearbyResidents) {
          // Check cooldown before queuing (5 minutes)
          // SET key value EX seconds NX (Only set if not exists)
          const cooldownKey = `cooldown:alert:${driverId}:${resident.residentId}`;
          const set = await redisClient.set(cooldownKey, '1', 'EX', 300, 'NX');
          
          if (set === 'OK') {
            // console.log(`Queuing notification for resident ${resident.residentId} (Driver ${driverId})`);
            await streamService.add('notifications', {
              type: 'proximity',
              driverId,
              residentId: resident.residentId,
              distance: resident.distance,
              timestamp: new Date().toISOString()
            });
          }
        }
      }

      // 3. Publish to Pub/Sub for WebSockets
      await redisPub.publish('location_updates', JSON.stringify({
        driverId,
        latitude: lat,
        longitude: lng,
        speed,
        heading,
        timestamp
      }));
    }

    // 4. Add to batch for DB persistence (Always save history)
    this.batch.push({
      driverId,
      latitude: lat,
      longitude: lng,
      speed,
      heading,
      timestamp
    });

    if (this.batch.length >= BATCH_SIZE) {
      await this.flushBatch();
    }
  }

  startBatchProcessor() {
    setInterval(() => {
      if (this.batch.length > 0) {
        this.flushBatch();
      }
    }, BATCH_TIMEOUT);
  }

  async flushBatch() {
    if (this.batch.length === 0 || this.isProcessing) return;

    this.isProcessing = true;
    const currentBatch = [...this.batch];
    this.batch = [];

    try {
      const pool = database.getPool();
      const client = await pool.connect();
      
      try {
        await client.query('BEGIN');
        
        // Bulk insert
        // Note: This is a simplified bulk insert. In production, use pg-format or similar.
        for (const item of currentBatch) {
          await client.query(
            `INSERT INTO vehicle_locations 
             (driver_id, latitude, longitude, location, speed, heading, timestamp)
             VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326), $4, $5, $6)`,
            [item.driverId, item.latitude, item.longitude, item.speed, item.heading, item.timestamp]
          );
          
          // Update driver active status
          await client.query(
            'UPDATE drivers SET is_active = true WHERE id = $1',
            [item.driverId]
          );
        }

        await client.query('COMMIT');
        console.log(`Flushed ${currentBatch.length} location updates to DB`);
      } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error flushing batch to DB:', err);
        // Put back in batch? Or log to failed queue?
        // For now, we lose them or rely on Redis stream replay if we didn't ACK (but we ACKed early)
        // Ideally, ACK after DB persistence, but that slows down the stream processing.
        // Better: ACK after processing, but if DB fails, log to a "failed_inserts" stream.
      } finally {
        client.release();
      }
    } catch (err) {
      console.error('Database connection error in worker:', err);
    } finally {
      this.isProcessing = false;
    }
  }
}

module.exports = new LocationWorker();
