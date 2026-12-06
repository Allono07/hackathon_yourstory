const { redisClient } = require('../config/redis');
const redisGeoService = require('../services/redisGeoService');
const streamService = require('../services/streamService');
const residentService = require('../services/residentService');

const notificationService = require('../services/notificationService');

class UserWorker {
  async start() {
    console.log('Starting User Worker...');
    await streamService.createGroup('user:updates', 'user_processors');
    this.processStream();
  }

  async processStream() {
    while (true) {
      try {
        const results = await redisClient.xreadgroup(
          'GROUP', 'user_processors', 'worker_1',
          'COUNT', '10',
          'BLOCK', '2000',
          'STREAMS', 'user:updates', '>'
        );

        if (results) {
          for (const [stream, messages] of results) {
            for (const [id, fields] of messages) {
              const data = {};
              for (let i = 0; i < fields.length; i += 2) {
                data[fields[i]] = fields[i + 1];
              }
              
              await this.processUserUpdate(data);
              await redisClient.xack('user:updates', 'user_processors', id);
            }
          }
        }
      } catch (error) {
        console.error('Error processing user stream:', error);
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }

  async processUserUpdate(data) {
    try {
      // Handle specific update types
      if (data.type === 'FCM_UPDATE') {
        await notificationService.updateResidentFCMToken(data.id, data.fcmToken);
        console.log(`Processed FCM update for ${data.id}`);
        return;
      }

      // Default: Full resident update
      // Ensure lat/lng are numbers
      if (data.latitude) data.latitude = parseFloat(data.latitude);
      if (data.longitude) data.longitude = parseFloat(data.longitude);

      await residentService.createOrUpdateResident(data);

      // 2. Update Redis GEO
      if (data.latitude && data.longitude && data.id) {
        await redisGeoService.updateResidentLocation(data.id, data.latitude, data.longitude);
      }
      
      console.log(`Processed user update for ${data.id}`);
    } catch (err) {
      console.error(`Failed to process user update for ${data.id}:`, err);
    }
  }
}

module.exports = new UserWorker();
