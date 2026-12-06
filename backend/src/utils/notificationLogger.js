const fs = require('fs');
const path = require('path');

class NotificationLogger {
  constructor() {
    this.logsDir = path.join(__dirname, '../../logs');
    this.ensureLogDirectory();
  }

  ensureLogDirectory() {
    if (!fs.existsSync(this.logsDir)) {
      fs.mkdirSync(this.logsDir, { recursive: true });
    }
  }

  getLogFilePath() {
    const today = new Date().toISOString().split('T')[0];
    return path.join(this.logsDir, `notifications-${today}.log`);
  }

  formatLogEntry(data) {
    const timestamp = new Date().toISOString();
    return JSON.stringify({
      timestamp,
      ...data
    }) + '\n';
  }

  log(data) {
    try {
      const logEntry = this.formatLogEntry(data);
      const logFile = this.getLogFilePath();
      fs.appendFileSync(logFile, logEntry);
    } catch (error) {
      console.error('Error writing to notification log:', error);
    }
  }

  logNotificationAttempt({ 
    driverId, 
    driverName,
    driverLocation,
    residentId, 
    residentName,
    residentLocation,
    distance,
    street,
    area,
    notificationType, // 'checkpoint' or 'geocode'
    checkpointId,
    checkpointName,
    fcmToken,
    success,
    error,
    cooldownActive,
    payload
  }) {
    this.log({
      type: 'notification_attempt',
      driver: {
        id: driverId,
        name: driverName,
        location: driverLocation
      },
      resident: {
        id: residentId,
        name: residentName,
        location: residentLocation,
        fcmToken: fcmToken ? `${fcmToken.substring(0, 20)}...` : null
      },
      proximity: {
        distance: distance ? `${distance}m` : null,
        street,
        area
      },
      notification: {
        type: notificationType,
        checkpoint: checkpointId ? {
          id: checkpointId,
          name: checkpointName
        } : null,
        payload
      },
      result: {
        success,
        cooldownActive,
        error: error ? error.message : null
      }
    });
  }

  logBatchNotification({
    driverId,
    driverName,
    driverLocation,
    notificationType,
    checkpointId,
    checkpointName,
    street,
    area,
    totalResidents,
    notifiedCount,
    skippedCooldown,
    errors
  }) {
    this.log({
      type: 'batch_notification',
      driver: {
        id: driverId,
        name: driverName,
        location: driverLocation
      },
      notification: {
        type: notificationType,
        checkpoint: checkpointId ? {
          id: checkpointId,
          name: checkpointName
        } : null,
        street,
        area
      },
      summary: {
        totalResidents,
        notifiedCount,
        skippedCooldown,
        failedCount: errors.length
      },
      errors: errors.length > 0 ? errors : undefined
    });
  }

  logCooldownSkip({ residentId, residentName, lastNotifiedAt, cooldownRemaining }) {
    this.log({
      type: 'cooldown_skip',
      resident: {
        id: residentId,
        name: residentName
      },
      cooldown: {
        lastNotifiedAt,
        remainingSeconds: Math.ceil(cooldownRemaining / 1000)
      }
    });
  }

  logFCMTokenUpdate({ residentId, residentName, oldToken, newToken, success, error }) {
    this.log({
      type: 'fcm_token_update',
      resident: {
        id: residentId,
        name: residentName
      },
      token: {
        old: oldToken ? `${oldToken.substring(0, 20)}...` : null,
        new: newToken ? `${newToken.substring(0, 20)}...` : null
      },
      result: {
        success,
        error: error ? error.message : null
      }
    });
  }

  // Helper method to read today's logs
  async readTodayLogs() {
    const logFile = this.getLogFilePath();
    if (!fs.existsSync(logFile)) {
      return [];
    }

    const content = fs.readFileSync(logFile, 'utf-8');
    return content
      .split('\n')
      .filter(line => line.trim())
      .map(line => JSON.parse(line));
  }

  // Generate a summary report
  async generateSummary() {
    const logs = await this.readTodayLogs();
    
    const summary = {
      date: new Date().toISOString().split('T')[0],
      totalNotifications: 0,
      successfulNotifications: 0,
      failedNotifications: 0,
      cooldownSkips: 0,
      uniqueResidents: new Set(),
      uniqueDrivers: new Set(),
      notificationsByType: {
        checkpoint: 0,
        geocode: 0
      },
      errors: []
    };

    logs.forEach(log => {
      if (log.type === 'notification_attempt') {
        summary.totalNotifications++;
        if (log.result.success) {
          summary.successfulNotifications++;
        } else if (log.result.error) {
          summary.failedNotifications++;
          summary.errors.push({
            resident: log.resident.name,
            error: log.result.error
          });
        }
        if (log.result.cooldownActive) {
          summary.cooldownSkips++;
        }
        if (log.resident.id) summary.uniqueResidents.add(log.resident.id);
        if (log.driver.id) summary.uniqueDrivers.add(log.driver.id);
        if (log.notification.type) {
          summary.notificationsByType[log.notification.type]++;
        }
      } else if (log.type === 'cooldown_skip') {
        summary.cooldownSkips++;
      }
    });

    summary.uniqueResidents = summary.uniqueResidents.size;
    summary.uniqueDrivers = summary.uniqueDrivers.size;

    return summary;
  }
}

module.exports = new NotificationLogger();
