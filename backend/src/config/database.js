const { Pool } = require('pg');

// Database connection pool (Singleton pattern)
class Database {
  constructor() {
    if (!Database.instance) {
      this.pool = new Pool({
        connectionString: process.env.DATABASE_URL || 
          'postgresql://postgres:netcore@localhost:5432/driver_tracking'
      });
      
      Database.instance = this;
    }
    
    return Database.instance;
  }

  async testConnection() {
    try {
      const result = await this.pool.query('SELECT NOW()');
      console.log('Database connected successfully');
      return result;
    } catch (err) {
      console.error('Database connection error:', err);
      throw err;
    }
  }

  getPool() {
    return this.pool;
  }

  async query(text, params) {
    return this.pool.query(text, params);
  }

  async close() {
    await this.pool.end();
  }
}

// Export singleton instance
const database = new Database();
module.exports = database;
