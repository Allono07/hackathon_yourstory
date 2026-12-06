const database = require('./database');

/**
 * Initialize database tables and extensions
 */
async function initializeDatabase() {
  const pool = database.getPool();

  try {
    // Try to enable PostGIS extension
    await pool.query('CREATE EXTENSION IF NOT EXISTS postgis');
    console.log('Ensured PostGIS extension exists');
  } catch (err) {
    console.warn('Could not create PostGIS extension (may lack permissions):', err.message);
  }

  // Create residents table
  try {
    await pool.query(`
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
        fcm_token TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Create spatial index
    await pool.query(
      'CREATE INDEX IF NOT EXISTS residents_location_gist ON residents USING GIST(location)'
    ).catch(() => {});

    // Migration: Ensure location column exists if table was created before PostGIS
    try {
      await pool.query('ALTER TABLE residents ADD COLUMN IF NOT EXISTS location geometry(Point,4326)');
    } catch (e) {
      // Ignore if column exists or other minor issues
    }

    // Migration: Ensure fcm_token column exists
    try {
      await pool.query('ALTER TABLE residents ADD COLUMN IF NOT EXISTS fcm_token TEXT');
    } catch (e) {
      // Ignore
    }
    // Migration: Ensure notification_preference column exists
    // Values: 'push', 'call', 'both' (default: 'push')
    try {
      await pool.query("ALTER TABLE residents ADD COLUMN IF NOT EXISTS notification_preference TEXT DEFAULT 'push'");
    } catch (e) {
      // Ignore
    }
    console.log('Ensured residents table exists (with location)');
  } catch (err) {
    console.error('Error creating residents table:', err.message);
  }

  // Create drivers table
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS drivers (
        id TEXT PRIMARY KEY,
        name TEXT,
        phone TEXT,
        is_active BOOLEAN DEFAULT false,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    
    // Migration: Ensure phone column exists
    try {
      await pool.query('ALTER TABLE drivers ADD COLUMN IF NOT EXISTS phone TEXT');
    } catch (e) {
      // Ignore
    }

    console.log('Ensured drivers table exists');
  } catch (err) {
    console.error('Error creating drivers table:', err.message);
  }

  // Create vehicle_locations table
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS vehicle_locations (
        id SERIAL PRIMARY KEY,
        driver_id TEXT REFERENCES drivers(id),
        latitude DOUBLE PRECISION,
        longitude DOUBLE PRECISION,
        location geometry(Point,4326),
        speed DOUBLE PRECISION,
        heading DOUBLE PRECISION,
        timestamp TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Create spatial index for vehicle locations
    await pool.query(
      'CREATE INDEX IF NOT EXISTS vehicle_locations_location_gist ON vehicle_locations USING GIST(location)'
    ).catch(() => {});

    console.log('Ensured vehicle_locations table exists');
  } catch (err) {
    console.error('Error creating vehicle_locations table:', err.message);
  }

  // Create checkpoints table
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS checkpoints (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        latitude DOUBLE PRECISION,
        longitude DOUBLE PRECISION,
        location geometry(Point,4326),
        radius INTEGER DEFAULT 100,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Create spatial index for checkpoints
    await pool.query(
      'CREATE INDEX IF NOT EXISTS checkpoints_location_gist ON checkpoints USING GIST(location)'
    ).catch(() => {});

    console.log('Ensured checkpoints table exists');
  } catch (err) {
    console.error('Error creating checkpoints table:', err.message);
  }

  // Create proximity_alerts table
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS proximity_alerts (
        id SERIAL PRIMARY KEY,
        driver_id TEXT REFERENCES drivers(id),
        checkpoint_id INTEGER REFERENCES checkpoints(id),
        distance DOUBLE PRECISION,
        alerted_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    console.log('Ensured proximity_alerts table exists');
  } catch (err) {
    console.error('Error creating proximity_alerts table:', err.message);
  }

  // Add other table initializations here as needed
}

module.exports = { initializeDatabase };
