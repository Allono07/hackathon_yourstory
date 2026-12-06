const express = require('express');
const router = express.Router();
const notificationLogger = require('../utils/notificationLogger');

/**
 * GET /api/notification-logs/today
 * Get all notification logs for today
 */
router.get('/today', async (req, res) => {
  try {
    const logs = await notificationLogger.readTodayLogs();
    res.json({
      success: true,
      count: logs.length,
      logs
    });
  } catch (error) {
    console.error('Error reading notification logs:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * GET /api/notification-logs/summary
 * Get notification summary for today
 */
router.get('/summary', async (req, res) => {
  try {
    const summary = await notificationLogger.generateSummary();
    res.json({
      success: true,
      summary
    });
  } catch (error) {
    console.error('Error generating summary:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * GET /api/notification-logs/resident/:id
 * Get all notifications sent to a specific resident today
 */
router.get('/resident/:id', async (req, res) => {
  try {
    const residentId = parseInt(req.params.id);
    const logs = await notificationLogger.readTodayLogs();
    
    const residentLogs = logs.filter(log => 
      log.type === 'notification_attempt' && 
      log.resident?.id === residentId
    );

    res.json({
      success: true,
      residentId,
      count: residentLogs.length,
      logs: residentLogs
    });
  } catch (error) {
    console.error('Error reading resident logs:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * GET /api/notification-logs/driver/:id
 * Get all notifications sent by a specific driver today
 */
router.get('/driver/:id', async (req, res) => {
  try {
    const driverId = parseInt(req.params.id);
    const logs = await notificationLogger.readTodayLogs();
    
    const driverLogs = logs.filter(log => 
      (log.type === 'notification_attempt' || log.type === 'batch_notification') && 
      log.driver?.id === driverId
    );

    res.json({
      success: true,
      driverId,
      count: driverLogs.length,
      logs: driverLogs
    });
  } catch (error) {
    console.error('Error reading driver logs:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * GET /api/notification-logs/type/:type
 * Get all notifications of a specific type (checkpoint/geocode)
 */
router.get('/type/:type', async (req, res) => {
  try {
    const notificationType = req.params.type;
    const logs = await notificationLogger.readTodayLogs();
    
    const typeLogs = logs.filter(log => 
      log.type === 'notification_attempt' && 
      log.notification?.type === notificationType
    );

    res.json({
      success: true,
      notificationType,
      count: typeLogs.length,
      logs: typeLogs
    });
  } catch (error) {
    console.error('Error reading type logs:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

module.exports = router;
