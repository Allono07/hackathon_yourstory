const driverService = require("../services/driverService");
const settings = require("../services/settingsStore");
const adminAuth = require("../services/adminAuthService");
const { authenticate } = require("../middleware/mobileAuth");

function publicRiderState(driver) {
  if (!driver || typeof driver !== "object") return driver;
  return {
    driverId: driver.driverId,
    latitude: driver.latitude,
    longitude: driver.longitude,
    status: driver.status,
    lastUpdate: driver.lastUpdate || driver.timestamp || null,
  };
}

class WebSocketManager {
  initialize(server) {
    this.io = new (require("socket.io").Server)(server, {
      cors: { origin: process.env.CORS_ORIGIN?.split(",") || false },
    });
    this.publicLive = this.io.of("/public-live");
    this.publicLive.on("connection", async (socket) => {
      const currentSettings = settings.getSettings();
      socket.emit("trackingSettings", {
        isTrackingEnabled: currentSettings.isTrackingEnabled,
      });
      try {
        const state = currentSettings.isTrackingEnabled
          ? await driverService.getDriverState()
          : [];
        socket.emit("driverState", state.map(publicRiderState));
      } catch (e) {
        socket.emit("trackingError", {
          message: "Tracking temporarily unavailable",
        });
      }
    });
    this.io.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth?.token;
        if (adminAuth.isValidToken(token)) {
          socket.data.admin = true;
          socket.data.token = token;
        } else socket.data.identity = await authenticate(token);
        next();
      } catch (e) {
        next(new Error("Authentication required"));
      }
    });
    this.io.on("connection", async (socket) => {
      socket.join(socket.data.admin ? "admin" : "residents");
      let expiry;
      if (socket.data.identity) {
        socket.join(`session:${socket.data.identity.sessionId}`);
        expiry = setTimeout(
          () => socket.disconnect(true),
          Math.max(0, socket.data.identity.expiresAt - Date.now()),
        );
      }
      socket.on("disconnect", () => clearTimeout(expiry));
      try {
        socket.emit(
          "driverState",
          settings.isTrackingEnabledStatus()
            ? await driverService.getDriverState()
            : [],
        );
      } catch (e) {
        socket.emit("trackingError", {
          message: "Tracking temporarily unavailable",
        });
      }
    });
    // Iterate the actual rider list. Persisted timestamps survive process restarts.
    this.inactivityCheckInterval = setInterval(async () => {
      try {
        for (const socket of this.io.sockets.sockets.values()) {
          if (socket.data.admin && !adminAuth.isValidToken(socket.data.token))
            socket.disconnect(true);
        }
        if (!settings.isTrackingEnabledStatus()) return;
        for (const state of await driverService.getDriverState()) {
          if (state.reason === "timeout") {
            this.io.emit("driverOffline", state);
            this.broadcastPublic("driverOffline", state);
          }
        }
      } catch (e) {
        console.error("Tracking timeout check failed:", e.message);
      }
    }, 15000);
    return this.io;
  }
  stopInactivityChecker() {
    clearInterval(this.inactivityCheckInterval);
    this.io?.close();
  }
  getIO() {
    return this.io;
  }
  broadcastPublic(event, data) {
    if (Array.isArray(data))
      this.publicLive?.emit(event, data.map(publicRiderState));
    else if (event === "trackingSettings")
      this.publicLive?.emit(event, {
        isTrackingEnabled: data?.isTrackingEnabled !== false,
      });
    else this.publicLive?.emit(event, publicRiderState(data));
  }
  async refreshPublicState() {
    const state = settings.isTrackingEnabledStatus()
      ? await driverService.getDriverState()
      : [];
    this.broadcastPublic("driverState", state);
  }
  getActiveConnectionsCount() {
    return this.io?.engine.clientsCount || 0;
  }
  broadcast(event, data) {
    this.io?.emit(event, data);
  }
}
module.exports = new WebSocketManager();
