// Load environment variables from .env file
require('dotenv').config();

// Import required packages
const express = require('express');           // Web framework
const cors = require('cors');                 // Allow cross-origin requests
const { Server } = require('socket.io');      // WebSocket for real-time
const http = require('http');                 // HTTP server
const { Pool } = require('pg');               // PostgreSQL connector
const { getDistance } = require('geolib');    // Distance calculation library
const { body, validationResult } = require('express-validator'); // input validation

// Create Express app and HTTP server
const app = express();
const server = http.createServer(app);

// Create WebSocket server
const io = new Server(server, {
  cors: {
    origin: '*',  // Allow any origin (Flutter app can connect)
    methods: ['GET', 'POST']
  }
});

// Database connection pool
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 
    'postgresql://postgres:netcore@localhost:5432/driver_tracking'
});

// Test database connection
pool.query('SELECT NOW()', (err, res) => {
  if (err) {
    console.error('Database connection error:', err);
  } else {
    console.log('Database connected successfully');
  }
});

// Try to enable PostGIS extension (may require appropriate DB permissions)
pool.query(`CREATE EXTENSION IF NOT EXISTS postgis`).then(() => {
  console.log('Ensured PostGIS extension exists (if permitted)');
}).catch(err => {
  console.warn('Could not create PostGIS extension (may lack permissions):', err.message || err);
});

// Ensure residents table exists (with PostGIS location column)
pool.query(`
  CREATE TABLE IF NOT EXISTS residents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    location geometry(Point,4326),
    street TEXT,
    lane_number TEXT,
    cross_number TEXT,
    pincode TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )
`).then(() => {
  // create a spatial index if PostGIS is available
  return pool.query(`CREATE INDEX IF NOT EXISTS residents_location_gist ON residents USING GIST(location)`).catch(() => {});
}).then(() => {
  console.log('Ensured residents table exists (with location)');
}).catch(err => {
  console.error('Error creating residents table:', err.message || err);
});

// Middleware
app.use(cors());           // Enable CORS
app.use(express.json());   // Parse JSON request bodies

// Store active WebSocket connections
const activeConnections = new Map();

// Track last seen timestamps for drivers (ms since epoch)
const driverLastSeen = new Map();

// Inactivity threshold (ms) after which a driver is considered offline
const INACTIVITY_THRESHOLD = (parseInt(process.env.INACTIVITY_THRESHOLD) || 5 * 60) * 1000; // default 5 minutes

// Proximity threshold in meters (triggers alert)
const PROXIMITY_THRESHOLD = parseInt(process.env.PROXIMITY_THRESHOLD) || 100;

// ============================================
// API ROUTES
// ============================================

// Residents API
// Create / upsert a resident record. The resident app should POST JSON with the fields:
// { id, name, latitude, longitude, street, laneNumber, crossNumber, pincode }
// Validation and creation/upsert for residents
app.post('/api/residents',
  // validation middleware
  [
    body('id').notEmpty().withMessage('id is required'),
    body('name').notEmpty().withMessage('name is required'),
    body('latitude').optional({ nullable: true }).isFloat({ min: -90, max: 90 }).withMessage('latitude must be a float between -90 and 90'),
    body('longitude').optional({ nullable: true }).isFloat({ min: -180, max: 180 }).withMessage('longitude must be a float between -180 and 180'),
    body('pincode').optional({ nullable: true }).isString().isLength({ min: 3, max: 12 }).withMessage('pincode looks invalid')
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const {
      id,
      name,
      latitude = null,
      longitude = null,
      street = null,
      laneNumber = null,
      crossNumber = null,
      pincode = null
    } = req.body || {};

    try {
      // Use ST_SetSRID(ST_MakePoint(lon, lat), 4326) for PostGIS location
      const result = await pool.query(
        `INSERT INTO residents (id, name, latitude, longitude, location, street, lane_number, cross_number, pincode)
         VALUES ($1,$2,$3,$4, CASE WHEN $3 IS NOT NULL AND $4 IS NOT NULL THEN ST_SetSRID(ST_MakePoint($4, $3), 4326) ELSE NULL END, $5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           latitude = EXCLUDED.latitude,
           longitude = EXCLUDED.longitude,
           location = EXCLUDED.location,
           street = EXCLUDED.street,
           lane_number = EXCLUDED.lane_number,
           cross_number = EXCLUDED.cross_number,
           pincode = EXCLUDED.pincode
         RETURNING id, name, latitude, longitude, street, lane_number as "laneNumber", cross_number as "crossNumber", pincode, created_at`,
        [String(id), name, latitude, longitude, street, laneNumber, crossNumber, pincode]
      );

      res.json({ success: true, resident: result.rows[0] });
    } catch (error) {
      console.error('Error saving resident:', error);
      res.status(500).json({ error: 'Failed to save resident' });
    }
  }
);

// Get list of residents
app.get('/api/residents', async (req, res) => {
  try {
    const result = await pool.query(`SELECT id, name, latitude, longitude, street, lane_number as "laneNumber", cross_number as "crossNumber", pincode, created_at FROM residents ORDER BY created_at DESC LIMIT 1000`);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching residents:', error);
    res.status(500).json({ error: 'Failed to fetch residents' });
  }
});

// Get single resident by id
app.get('/api/residents/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(`SELECT id, name, latitude, longitude, street, lane_number as "laneNumber", cross_number as "crossNumber", pincode, created_at FROM residents WHERE id = $1 LIMIT 1`, [String(id)]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Resident not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching resident:', error);
    res.status(500).json({ error: 'Failed to fetch resident' });
  }
});


// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Serve static files from public folder
app.use(express.static('public'));

// Serve dashboard
app.get('/dashboard', (req, res) => {
  res.sendFile(__dirname + '/public/dashboard.html');
});

// Get all checkpoints
app.get('/api/checkpoints', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT id, name, latitude, longitude, radius
      FROM checkpoints
      ORDER BY id
    `);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching checkpoints:', error);
    res.status(500).json({ error: 'Failed to fetch checkpoints' });
  }
});

// Add new checkpoint
app.post('/api/checkpoints', async (req, res) => {
  const { name, latitude, longitude, radius = 100 } = req.body;
  
  try {
    const result = await pool.query(`
      INSERT INTO checkpoints (name, latitude, longitude, location, radius)
      VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326), $4)
      RETURNING id, name, latitude, longitude, radius
    `, [name, latitude, longitude, radius]);
    
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error adding checkpoint:', error);
    res.status(500).json({ error: 'Failed to add checkpoint' });
  }
});

// ============================================
// MAIN ENDPOINT: Update driver location
// ============================================
app.post('/api/location/update', async (req, res) => {
  const { driverId, latitude, longitude, speed, heading, timestamp } = req.body;

  try {
    // 1. Save location to database
    await pool.query(`
      INSERT INTO vehicle_locations 
      (driver_id, latitude, longitude, location, speed, heading, timestamp)
      VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326), $4, $5, $6)
    `, [driverId, latitude, longitude, speed, heading, timestamp || new Date()]);

    // 2. Calculate distance to all checkpoints
    const checkpoints = await pool.query(`
      SELECT 
        id, name, latitude, longitude, radius,
        ST_Distance(
          location,
          ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
        ) as distance
      FROM checkpoints
    `, [longitude, latitude]);

    const proximityAlerts = [];

    // 3. Check proximity to each checkpoint
    for (const checkpoint of checkpoints.rows) {
      const distance = checkpoint.distance;
      
      // If within radius, trigger alert
      if (distance <= checkpoint.radius) {
        // Check if alert sent recently (prevent spam)
        const recentAlert = await pool.query(`
          SELECT id FROM proximity_alerts
          WHERE driver_id = $1 
          AND checkpoint_id = $2
          AND alerted_at > NOW() - INTERVAL '5 minutes'
          LIMIT 1
        `, [driverId, checkpoint.id]);

        // Send alert only if not sent recently
        if (recentAlert.rows.length === 0) {
          // Save alert to database
          await pool.query(`
            INSERT INTO proximity_alerts (driver_id, checkpoint_id, distance)
            VALUES ($1, $2, $3)
          `, [driverId, checkpoint.id, distance]);

          // Create alert object
          const alert = {
            driverId,
            checkpointId: checkpoint.id,
            checkpointName: checkpoint.name,
            distance: Math.round(distance),
            latitude,
            longitude,
            timestamp: new Date().toISOString()
          };

          proximityAlerts.push(alert);

          // Broadcast alert to all connected dashboards
          io.emit('proximityAlert', alert);

          console.log(`🚨 ALERT: Driver ${driverId} is ${Math.round(distance)}m from ${checkpoint.name}`);
        }
      }
    }

    // 4. Broadcast location update to dashboards
    io.emit('locationUpdate', {
      driverId,
      latitude,
      longitude,
      speed,
      heading,
      timestamp: timestamp || new Date().toISOString()
    });

    // Update last-seen for this driver
    try {
      driverLastSeen.set(String(driverId), Date.now());
    } catch (e) {
      console.error('Error updating driverLastSeen:', e);
    }

    // 5. Send response to driver's phone
    res.json({ 
      success: true, 
      proximityAlerts,
      message: proximityAlerts.length > 0 
        ? `Driver near ${proximityAlerts.length} checkpoint(s)` 
        : 'Location updated'
    });

  } catch (error) {
    console.error('Error updating location:', error);
    res.status(500).json({ error: 'Failed to update location' });
  }
});

// Endpoint for drivers to explicitly signal they have stopped tracking
app.post('/api/location/stop', async (req, res) => {
  const { driverId, timestamp } = req.body || {};

  if (!driverId) {
    return res.status(400).json({ error: 'driverId is required' });
  }

  try {
    // Optionally: persist stop event to DB if desired
    // For now, emit an offline event to dashboards and remove from last-seen map
    const stopTimestamp = timestamp || new Date().toISOString();

    // Remove last seen entry so periodic cleaner won't re-emit
    driverLastSeen.delete(String(driverId));

    // Notify dashboards in real-time
    io.emit('driverOffline', { driverId, timestamp: stopTimestamp, reason: 'stopped' });

    console.log(`Driver ${driverId} sent stop at ${stopTimestamp}`);

    res.json({ success: true });
  } catch (error) {
    console.error('Error handling stop request:', error);
    res.status(500).json({ error: 'Failed to process stop request' });
  }
});

// Periodic task to detect inactive drivers and emit offline events
setInterval(() => {
  const now = Date.now();

  for (const [driverId, lastSeen] of Array.from(driverLastSeen.entries())) {
    if (now - lastSeen > INACTIVITY_THRESHOLD) {
      // Consider the driver offline
      driverLastSeen.delete(driverId);
      io.emit('driverOffline', { driverId, timestamp: new Date().toISOString(), reason: 'timeout' });
      console.log(`Driver ${driverId} marked offline due to inactivity`);
    }
  }
}, 60 * 1000); // run every minute

// Get driver location history
app.get('/api/location/history/:driverId', async (req, res) => {
  const { driverId } = req.params;
  const { limit = 50 } = req.query;

  try {
    const result = await pool.query(`
      SELECT latitude, longitude, speed, heading, timestamp
      FROM vehicle_locations
      WHERE driver_id = $1
      ORDER BY timestamp DESC
      LIMIT $2
    `, [driverId, limit]);

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching location history:', error);
    res.status(500).json({ error: 'Failed to fetch location history' });
  }
});

// Get recent proximity alerts
app.get('/api/alerts/recent', async (req, res) => {
  const { limit = 20 } = req.query;

  try {
    const result = await pool.query(`
      SELECT 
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
      LIMIT $1
    `, [limit]);

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching alerts:', error);
    res.status(500).json({ error: 'Failed to fetch alerts' });
  }
});

// ============================================
// WEBSOCKET CONNECTION HANDLING
// ============================================
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  activeConnections.set(socket.id, socket);

  // Handle disconnection
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    activeConnections.delete(socket.id);
  });
});

// ============================================
// START SERVER
// ============================================
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`WebSocket server ready`);
  console.log(`Proximity threshold: ${PROXIMITY_THRESHOLD}m`);
});