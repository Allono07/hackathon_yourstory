const driverService = require("../services/driverService");
const settingsStore = require("../services/settingsStore");

/**
 * Driver Controller — persisted locations and authenticated live updates.
 */
class DriverController {
  constructor(io) {
    this.io = io;
  }

  setSocketIO(io) {
    this.io = io;
  }

  async updateLocation(req, res) {
    const { speed, heading } = req.body;

    try {
      const result = await driverService.updateLocation(req.body);

      if (!settingsStore.isTrackingEnabledStatus()) {
        // Tracking is disabled globally. We ignore the update entirely, or
        // we could just save the state but not broadcast. The request says:
        // "even if the location is being sent from the rider we should not show on the dashboard ui if the flag is off"
        // Returning success so the rider app doesn't crash, but not emitting to socket.
        return res.json({
          success: true,
          driver: result.driverState,
          alerts: [],
          message: "Tracking is disabled globally",
        });
      }

      if (this.io) {
        const locationUpdate = {
          ...result.driverState,
          speed,
          heading,
          timestamp: result.driverState.lastUpdate,
        };
        this.io.emit("locationUpdate", locationUpdate);
        require("../utils/websocketManager").broadcastPublic(
          "locationUpdate",
          locationUpdate,
        );
      }
      // Publish the saved location before slower push/call delivery.
      result.proximityAlerts = await driverService.sendAlerts(
        result.driverState,
      );
      for (const alert of result.proximityAlerts)
        this.io?.to("admin").emit("proximityAlert", alert);

      res.json({
        success: true,
        driver: result.driverState,
        alerts: { attempted: result.proximityAlerts.length },
      });
    } catch (error) {
      console.error("Error updating location:", error);
      const status = error.statusCode || 500;
      res.status(status).json({
        success: false,
        error: error.message || "Internal server error",
      });
    }
  }

  async stop(req, res) {
    try {
      const { driverId } = req.body;
      const offlineData = await driverService.stopDriver(driverId);

      if (this.io && settingsStore.isTrackingEnabledStatus()) {
        this.io.emit("driverState", offlineData);
        this.io.emit("driverOffline", offlineData);
        require("../utils/websocketManager").broadcastPublic(
          "driverState",
          offlineData,
        );
        require("../utils/websocketManager").broadcastPublic(
          "driverOffline",
          offlineData,
        );
      }

      res.json({ success: true, driver: offlineData });
    } catch (error) {
      const status = error.statusCode || 500;
      res.status(status).json({
        success: false,
        error: error.message || "Internal server error",
      });
    }
  }

  async getStatus(req, res) {
    res.json({
      success: true,
      driver: settingsStore.isTrackingEnabledStatus()
        ? await driverService.getDriverState()
        : [],
      isTrackingEnabled: settingsStore.isTrackingEnabledStatus(),
    });
  }
}

module.exports = new DriverController();
