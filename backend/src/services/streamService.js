const { redisClient } = require('../config/redis');

class StreamService {
  /**
   * Add an event to a Redis Stream
   * @param {string} streamKey - The key of the stream
   * @param {Object} data - The data object to store (will be flattened to key-value pairs)
   */
  async add(streamKey, data) {
    try {
      // Redis XADD expects arguments as: key, ID (* for auto), field1, value1, field2, value2...
      const args = [streamKey, '*'];
      
      for (const [key, value] of Object.entries(data)) {
        args.push(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
      }

      const id = await redisClient.xadd(...args);
      return id;
    } catch (error) {
      console.error(`Error adding to stream ${streamKey}:`, error);
      throw error;
    }
  }

  /**
   * Create a consumer group if it doesn't exist
   */
  async createGroup(streamKey, groupName) {
    try {
      await redisClient.xgroup('CREATE', streamKey, groupName, '$', 'MKSTREAM');
    } catch (error) {
      if (!error.message.includes('BUSYGROUP')) {
        throw error;
      }
      // Group already exists, ignore
    }
  }
}

module.exports = new StreamService();
