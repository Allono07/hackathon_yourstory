const alertService = require('../services/alertService');

/**
 * Alert Controller - handles HTTP requests for alerts
 */
class AlertController {
  /**
   * Get recent alerts
   */
  async getRecent(req, res) {
    const limit = parseInt(req.query.limit) || 20;
    const alerts = await alertService.getRecentAlerts(limit);
    res.json(alerts);
  }

  /**
   * Get alerts by driver
   */
  async getByDriver(req, res) {
    const { driverId } = req.params;
    const limit = parseInt(req.query.limit) || 20;
    const alerts = await alertService.getAlertsByDriver(driverId, limit);
    res.json(alerts);
  }

  /**
   * Get alerts by checkpoint
   */
  async getByCheckpoint(req, res) {
    const { checkpointId } = req.params;
    const limit = parseInt(req.query.limit) || 20;
    const alerts = await alertService.getAlertsByCheckpoint(checkpointId, limit);
    res.json(alerts);
  }

  /**
   * Delete a specific alert
   */
  async deleteAlert(req, res) {
    const { id } = req.params;
    const deleted = await alertService.deleteAlert(id);
    
    if (!deleted) {
      return res.status(404).json({ error: 'Alert not found' });
    }
    
    res.json({ success: true, message: 'Alert deleted' });
  }

  /**
   * Delete all alerts
   */
  async deleteAll(req, res) {
    const count = await alertService.deleteAllAlerts();
    res.json({ success: true, message: `${count} alerts deleted` });
  }

  /**
   * Delete old alerts
   */
  async deleteOld(req, res) {
    const days = parseInt(req.query.days) || 7;
    const count = await alertService.deleteOldAlerts(days);
    res.json({ success: true, message: `${count} old alerts deleted` });
  }
}

module.exports = new AlertController();
