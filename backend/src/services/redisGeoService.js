const { redisClient } = require('../config/redis');

class RedisGeoService {
  /**
   * Update driver location in Redis GEO index
   */
  async updateDriverLocation(driverId, lat, lng) {
    // GEOADD key longitude latitude member
    await redisClient.geoadd('drivers:geo', lng, lat, driverId);
    // Set expiry for the driver key if needed, but GEOADD adds to a sorted set.
    // We might want to store extra data (speed, heading) in a hash
    await redisClient.hset(`driver:${driverId}:data`, {
      lat, lng, timestamp: Date.now()
    });
    // Expire data after 1 hour of inactivity
    await redisClient.expire(`driver:${driverId}:data`, 60); // Changed to 60 seconds for testing/faster cleanup
    
    // Clear stopped status if it exists (driver is active again)
    await redisClient.del(`driver:${driverId}:stopped_at`);
  }

  /**
   * Remove driver from Redis GEO index and mark as stopped
   */
  async removeDriver(driverId) {
    await redisClient.zrem('drivers:geo', driverId);
    await redisClient.del(`driver:${driverId}:data`);
    // Set stopped_at with 1 hour expiry (sufficient to clear any backlog)
    await redisClient.set(`driver:${driverId}:stopped_at`, Date.now(), 'EX', 3600);
  }

  /**
   * Get the timestamp when the driver stopped
   */
  async getDriverStoppedAt(driverId) {
    return await redisClient.get(`driver:${driverId}:stopped_at`);
  }

  /**
   * Update resident location in Redis GEO index
   */
  async updateResidentLocation(residentId, lat, lng) {
    await redisClient.geoadd('residents:geo', lng, lat, residentId);
  }

  /**
   * Find residents near a driver
   * @param {number} lat 
   * @param {number} lng 
   * @param {number} radius - in meters
   */
  async findNearbyResidents(lat, lng, radius) {
    // GEORADIUS key longitude latitude radius m|km|ft|mi [WITHCOORD] [WITHDIST] [WITHHASH] [COUNT count] [ASC|DESC] [STORE key] [STOREDIST key]
    // Using GEORADIUS_RO (Read Only)
    const residents = await redisClient.georadius(
      'residents:geo', 
      lng, 
      lat, 
      radius, 
      'm', 
      'WITHDIST'
    );
    
    // residents is [[member, distance], [member, distance], ...]
    return residents.map(([member, distance]) => ({
      residentId: member,
      distance: parseFloat(distance)
    }));
  }

  /**
   * Find drivers near a location
   */
  async findNearbyDrivers(lat, lng, radius) {
    const drivers = await redisClient.georadius(
      'drivers:geo',
      lng,
      lat,
      radius,
      'm',
      'WITHDIST',
      'WITHCOORD'
    );

    // Fetch extra data for each driver
    const results = await Promise.all(drivers.map(async ([member, distance, coords]) => {
      const data = await redisClient.hgetall(`driver:${member}:data`);
      
      // If data is empty (key expired), the driver is inactive
      if (!data || Object.keys(data).length === 0) {
        // Lazily remove from GEO index
        redisClient.zrem('drivers:geo', member).catch(err => console.error('Error removing stale driver:', err));
        return null;
      }

      return {
        driverId: member,
        distance: parseFloat(distance),
        latitude: parseFloat(coords[1]),
        longitude: parseFloat(coords[0]),
        ...data
      };
    }));

    // Filter out nulls (inactive drivers)
    return results.filter(driver => driver !== null);
  }
}

module.exports = new RedisGeoService();
