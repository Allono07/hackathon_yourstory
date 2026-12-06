const { PROXIMITY_THRESHOLD } = require("../config/constants");

/**
 * Persisted settings, cached for a single backend instance.
 */
class SettingsStore {
  constructor() {
    this.proximityThreshold = PROXIMITY_THRESHOLD;
    this.communicationsComputingEnabled = true;
    this.isTrackingEnabled = true;
  }

  getSettings() {
    return {
      proximityThreshold: this.proximityThreshold,
      communicationsComputingEnabled: this.communicationsComputingEnabled,
      isTrackingEnabled: this.isTrackingEnabled,
    };
  }

  getProximityThreshold() {
    return this.proximityThreshold;
  }

  isCommunicationsComputingEnabled() {
    return this.communicationsComputingEnabled;
  }

  isTrackingEnabledStatus() {
    return this.isTrackingEnabled;
  }

  async updateSettings({
    proximityThreshold,
    communicationsComputingEnabled,
    isTrackingEnabled,
  }) {
    for (const v of [communicationsComputingEnabled, isTrackingEnabled])
      if (v !== undefined && typeof v !== "boolean")
        throw new Error("Settings switches must be boolean");
    let nextTracking =
      isTrackingEnabled !== undefined
        ? Boolean(isTrackingEnabled)
        : this.isTrackingEnabled;

    // If tracking is explicitly being disabled, automatically disable computing as well
    if (isTrackingEnabled !== undefined && !Boolean(isTrackingEnabled)) {
      communicationsComputingEnabled = false;
    }

    let nextComputing =
      communicationsComputingEnabled !== undefined
        ? Boolean(communicationsComputingEnabled)
        : this.communicationsComputingEnabled;

    // Validate that we cannot turn on computing if tracking will be off
    if (
      communicationsComputingEnabled !== undefined &&
      Boolean(communicationsComputingEnabled) === true
    ) {
      if (!nextTracking) {
        throw new Error(
          "cannot enable compute and send alerts, first enable Enable Rider Tracking",
        );
      }
    }

    let nextThreshold = this.proximityThreshold;
    if (proximityThreshold !== undefined) {
      const value = parseInt(proximityThreshold, 10);
      if (Number.isNaN(value) || value < 1 || value > 5000) {
        throw new Error("proximityThreshold must be between 1 and 5000 meters");
      }
      nextThreshold = value;
    }

    const next = {
      proximityThreshold: nextThreshold,
      communicationsComputingEnabled: nextTracking && nextComputing,
      isTrackingEnabled: nextTracking,
    };
    const { db, result } = require("./userStore");
    await result(
      db().from("app_settings").upsert({ id: true, settings: next }),
    );
    Object.assign(this, next);
    const websocket = require("../utils/websocketManager");
    websocket.getIO()?.emit("trackingSettings", next);
    websocket.broadcastPublic("trackingSettings", next);
    if (!nextTracking) {
      websocket.getIO()?.emit("driverState", []);
      websocket.broadcastPublic("driverState", []);
    } else {
      websocket.refreshPublicState().catch((error) =>
        console.error("Public live map refresh failed:", error.message),
      );
    }
    return this.getSettings();
  }
  async initialize() {
    const { db, result } = require("./userStore");
    const row = await result(
      db().from("app_settings").select("settings").eq("id", true).maybeSingle(),
    );
    if (row) Object.assign(this, row.settings);
  }
}
module.exports = new SettingsStore();
