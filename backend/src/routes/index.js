const { requireAdmin } = require("../middleware/adminAuth");
const { requireMobile } = require("../middleware/mobileAuth");
const { requireControlAuth } = require("../middleware/controlAuth");
const { asyncHandler } = require("../middleware/errorHandler");
const driverRoutes = require("./driverRoutes");
const adminRoutes = require("./adminRoutes");
const betaRoutes = require("./betaRoutes");
const userStore = require("../services/userStore");
const settingsStore = require("../services/settingsStore");
const {
  ALERT_COOLDOWN,
  GA_MEASUREMENT_ID,
  SIMULATION_DASHBOARD_URL,
  WEB_PUSH_ENABLED,
  SUPPORT_WHATSAPP,
} = require("../config/constants");

function registerRoutes(app) {
  app.use("/auth/v1", require("./mobileAuthRoutes"));
  app.use("/api/me", require("./mobileRoutes"));
  app.get(
    "/api/residents",
    requireAdmin,
    asyncHandler(async (req, res) =>
      res.json({
        success: true,
        data: await userStore.getAllResidents(req.query),
      }),
    ),
  );
  app.get(
    "/api/riders/live",
    requireMobile,
    asyncHandler(async (req, res) =>
      res.json({
        data: settingsStore.isTrackingEnabledStatus()
          ? await require("../services/driverService").getDriverState()
          : [],
      }),
    ),
  );
  app.use("/api/location", driverRoutes);
  app.use("/api/ai", require("./aiRoutes"));
  app.use("/api/admin", adminRoutes);
  app.use("/api/beta", betaRoutes);
  app.use("/api/public/sim-ai", require("./simAiRoutes"));

  app.get("/api/public/config", (req, res) => {
    res.json({
      googleAnalytics: {
        measurementId: GA_MEASUREMENT_ID,
      },
      simulationDashboardUrl: SIMULATION_DASHBOARD_URL,
      firebaseWeb: {
        apiKey: WEB_PUSH_ENABLED ? (process.env.FIREBASE_WEB_API_KEY || null) : null,
        authDomain: WEB_PUSH_ENABLED ? (process.env.FIREBASE_WEB_AUTH_DOMAIN || null) : null,
        projectId: WEB_PUSH_ENABLED ? (process.env.FIREBASE_WEB_PROJECT_ID || null) : null,
        messagingSenderId: WEB_PUSH_ENABLED ? (process.env.FIREBASE_WEB_MESSAGING_SENDER_ID || null) : null,
        appId: WEB_PUSH_ENABLED ? (process.env.FIREBASE_WEB_APP_ID || null) : null,
      },
      webPush: {
        enabled: WEB_PUSH_ENABLED,
        vapidPublicKey: WEB_PUSH_ENABLED ? (process.env.FIREBASE_WEB_VAPID_PUBLIC_KEY || null) : null,
      },
      auth: {
        mockOtpEnabled: process.env.AUTH_MOCK_OTP_ENABLED === 'true',
        otpTtlSeconds: 180,
        otpCooldownSeconds: 180,
      },
      supportWhatsapp: SUPPORT_WHATSAPP || null,
    });
  });

  app.post("/api/tracking/services", requireControlAuth, async (req, res) => {
    const { enabled } = req.body;
    try {
      const settings = await settingsStore.updateSettings({
        isTrackingEnabled: enabled,
      });
      res.json({ success: true, settings });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  app.post("/api/alerts/services", requireControlAuth, async (req, res) => {
    const { enabled } = req.body;
    try {
      const settings = await settingsStore.updateSettings({
        communicationsComputingEnabled: enabled,
      });
      res.json({ success: true, settings });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  app.get("/health", (req, res) =>
    res.json({ status: "ok", mode: "supabase" }),
  );

  app.get("/dashboard", (req, res) => {
    res.sendFile(
      require("path").join(__dirname, "../../public/dashboard.html"),
    );
  });

  app.get("/signin", (req, res) => {
    res.sendFile(require("path").join(__dirname, "../../public/signin.html"));
  });

  app.get("/admin", (req, res) => {
    res.sendFile(require("path").join(__dirname, "../../public/admin.html"));
  });
}

module.exports = { registerRoutes };
