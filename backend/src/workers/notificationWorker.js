const { redisClient } = require('../config/redis');
const streamService = require('../services/streamService');
const notificationService = require('../services/notificationService');
const redisGeoService = require('../services/redisGeoService');

class NotificationWorker {
  async start() {
    console.log('Starting Notification Worker...');
    await streamService.createGroup('notifications', 'notification_processors');
    this.processStream();
  }

  async processStream() {
    while (true) {
      try {
        const results = await redisClient.xreadgroup(
          'GROUP', 'notification_processors', 'worker_1',
          'COUNT', '50',
          'BLOCK', '2000',
          'STREAMS', 'notifications', '>'
        );

        if (results) {
          for (const [stream, messages] of results) {
            // Process messages in parallel
            await Promise.all(messages.map(async ([id, fields]) => {
              const data = {};
              for (let i = 0; i < fields.length; i += 2) {
                data[fields[i]] = fields[i + 1];
              }

              // console.log(`Processing notification task for driver ${data.driverId}`);
              await this.processNotification(data);
              await redisClient.xack('notifications', 'notification_processors', id);
            }));
          }
        }
      } catch (error) {
        console.error('Error processing notification stream:', error);
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }

  async processNotification(data) {
    try {
      if (data.type === 'proximity') {
        console.log(`Processing notification for resident ${data.residentId} from driver ${data.driverId}`);
        
        // Check if driver has stopped
        const stoppedAt = await redisGeoService.getDriverStoppedAt(data.driverId);
        
        // If stoppedAt exists, strictly skip the notification.
        // This ensures that if a driver is stopped, NO alerts go out, regardless of race conditions.
        if (stoppedAt) {
           console.log(`Skipping notification for stopped driver ${data.driverId}`);
           return;
        }

        // Send FCM
        await notificationService.sendProximityAlert(
          data.residentId,
          data.driverId,
          parseFloat(data.distance)
        );
        // Removed misleading log "Sent notification..." since sendProximityAlert logs success/failure internally
      }
    } catch (err) {
      console.error('Error sending notification:', err);
    }
  }
}

module.exports = new NotificationWorker();
