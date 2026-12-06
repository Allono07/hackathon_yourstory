const store = require("./userStore");
const { db, result, allRows } = store;
const settings = require("./settingsStore");
const { INACTIVITY_THRESHOLD } = require("../config/constants");
class DriverService {
  async getDriverState() {
    const rows = await allRows(() =>
      db()
        .from("app_rider_locations")
        .select("state,received_at")
        .order("rider_id"),
    );
    return rows.map((r) =>
      Date.now() - Date.parse(r.received_at) > INACTIVITY_THRESHOLD
        ? { ...r.state, status: "stopped", reason: "timeout" }
        : r.state,
    );
  }
  async updateLocation(data) {
    if (!(await store.isValidDriver(data.driverId)))
      throw Object.assign(new Error("Unknown rider"), { statusCode: 403 });
    const previous = await result(
      db()
        .from("app_rider_locations")
        .select("state")
        .eq("rider_id", String(data.driverId))
        .maybeSingle(),
    );
    const driverState = {
      driverId: data.driverId,
      latitude: Number(data.latitude),
      longitude: Number(data.longitude),
      speed: data.speed ?? null,
      heading: data.heading ?? null,
      status: "active",
      lastUpdate: new Date().toISOString(),
      reason: null,
    };
    await result(
      db()
        .from("app_rider_locations")
        .upsert({
          rider_id: String(data.driverId),
          state: driverState,
          received_at: driverState.lastUpdate,
        }),
    );
    if (previous?.state?.status !== "active") {
      await require("./riderOperationsService")
        .recordEvent(data.driverId, "started_location_tracking", {
          source: "first_location_update",
        })
        .catch((error) => console.error("[Rider event] tracking start not recorded:", error.message));
    }
    return { driverState, proximityAlerts: [] };
  }
  async sendAlerts(driverState) {
    const data = driverState;
    const proximityAlerts = [];
    if (
      settings.isTrackingEnabledStatus() &&
      settings.isCommunicationsComputingEnabled()
    ) {
      const nearby = await store.findAllResidentsWithinRadius(
        driverState.latitude,
        driverState.longitude,
        settings.getProximityThreshold(),
      );
      for (const r of nearby) {
        const notification =
          await require("./notificationService").sendProximityAlert(
            r,
            data.driverId,
            r.distance,
          );
        proximityAlerts.push({
          driverId: data.driverId,
          residentId: r.id,
          residentName: r.name,
          distance: r.distance,
          notified: notification.sent,
          timestamp: driverState.lastUpdate,
        });
      }
    }
    return proximityAlerts;
  }
  async stopDriver(driverId) {
    const existingRow = await result(
      db()
        .from("app_rider_locations")
        .select("state")
        .eq("rider_id", String(driverId))
        .maybeSingle(),
    );
    const existing = existingRow?.state || {};
    const state = {
      ...existing,
      driverId,
      status: "stopped",
      reason: "stopped",
      lastUpdate: new Date().toISOString(),
    };
    await result(
      db()
        .from("app_rider_locations")
        .upsert({ rider_id: driverId, state, received_at: state.lastUpdate }),
    );
    if (existing.status === "active") {
      await require("./riderOperationsService")
        .recordEvent(driverId, "stopped_location_tracking", {
          source: "location_stop_endpoint",
        })
        .catch((error) => console.error("[Rider event] tracking stop not recorded:", error.message));
    }
    return state;
  }
}
module.exports = new DriverService();
