const adminAuthService = require("../services/adminAuthService");
const userStore = require("../services/userStore");
const settingsStore = require("../services/settingsStore");
const notificationService = require("../services/notificationService");
const applicationLogStore = require("../services/applicationLogStore");
const riderOperations = require("../services/riderOperationsService");
const { ALERT_COOLDOWN, WEB_PUSH_ENABLED } = require("../config/constants");

async function setResidentWebPushEnabled(residentId, enabled) {
  let query = userStore.db().from("app_web_push_subscriptions")
    .update({ push_enabled: enabled, updated_at: new Date().toISOString() })
    .eq("resident_id", residentId);
  if (enabled) query = query.not("fcm_token", "is", null);
  const updated = await userStore.result(query.select("installation_id"));
  if (enabled && updated.length === 0)
    throw Object.assign(new Error("No browser push token is registered. The resident must enable browser push once first."), { statusCode: 409 });
  return updated.length;
}

async function getResidentsWithDeviceInfo(options) {
  const residents = await userStore.getAllResidents(options);
  const authUserIds = residents.map((resident) => resident.authUserId).filter(Boolean);
  const sessions = authUserIds.length
    ? await userStore.result(
        userStore
          .db()
          .from("app_device_sessions")
          .select("auth_user_id,installation_id,push_enabled,fcm_token")
          .in("auth_user_id", authUserIds)
          .is("revoked_at", null)
          .gt("expires_at", new Date().toISOString()),
      )
    : [];
  const residentIds = residents.map((resident) => resident.id).filter(Boolean);
  const webPushSubscriptions = WEB_PUSH_ENABLED && residentIds.length
    ? await userStore.result(
        userStore
          .db()
          .from("app_web_push_subscriptions")
          .select("resident_id,installation_id,push_enabled,fcm_token")
          .in("resident_id", residentIds),
      )
    : [];

  return residents.map((resident) => ({
    ...resident,
    activeDevices: sessions.filter((session) => session.auth_user_id === resident.authUserId).length,
    pushDevices: sessions.filter(
      (session) => session.auth_user_id === resident.authUserId && session.push_enabled && session.fcm_token,
    ).length,
    mobilePushTokens: sessions
      .filter((session) => session.auth_user_id === resident.authUserId && session.fcm_token)
      .map((session) => ({ installationId: session.installation_id, enabled: session.push_enabled === true, token: session.fcm_token })),
    ...(WEB_PUSH_ENABLED
      ? {
          webPushDevices: webPushSubscriptions.filter(
            (subscription) => subscription.resident_id === resident.id && subscription.push_enabled && subscription.fcm_token,
          ).length,
          webPushBrowsers: webPushSubscriptions.filter((subscription) => subscription.resident_id === resident.id).length,
          webPushTokens: webPushSubscriptions
            .filter((subscription) => subscription.resident_id === resident.id && subscription.fcm_token)
            .map((subscription) => ({ installationId: subscription.installation_id, enabled: subscription.push_enabled === true, token: subscription.fcm_token })),
        }
      : {}),
  }));
}

class AdminController {
  login(req, res) {
    const { username, password } = req.body;
    if (!username || !password) {
      return res
        .status(400)
        .json({
          success: false,
          message: "username and password are required",
        });
    }

    const session = adminAuthService.login(username, password);
    if (!session) {
      return res
        .status(401)
        .json({ success: false, message: "Invalid credentials" });
    }

    res.json({ success: true, ...session });
  }

  logout(req, res) {
    adminAuthService.logout(req.adminToken);
    res.json({ success: true, message: "Logged out" });
  }

  async getOverview(req, res) {
    const includeResidents = req.query.includeResidents !== "false";
    res.json({
      success: true,
      webPushEnabled: WEB_PUSH_ENABLED,
      mockOtpEnabled: process.env.AUTH_MOCK_OTP_ENABLED === 'true',
      settings: settingsStore.getSettings(),
      riders: await userStore.getDriverIds(),
      ...(includeResidents ? { residents: await getResidentsWithDeviceInfo(req.query) } : {}),
      residentCount: await userStore.countResidents(),
      riderDetails: await riderOperations.riderOverview(),
      alertCooldownMinutes: ALERT_COOLDOWN,
    });
  }

  async getResidents(req, res) {
    const { page = 1, limit = 50, search = "" } = req.query;
    res.json({
      success: true,
      residents: await getResidentsWithDeviceInfo({ page, limit, search }),
      residentCount: await userStore.countResidents(),
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(200, Math.max(1, Number(limit) || 50)),
    });
  }

  getLogs(req, res) {
    const { level = "", search = "", limit = 300 } = req.query;
    res.json({
      success: true,
      stats: applicationLogStore.getStats(),
      logs: applicationLogStore.getLogs({ level, search, limit }),
    });
  }

  async getMockOtpRequests(req, res) {
    if (process.env.AUTH_MOCK_OTP_ENABLED !== 'true')
      return res.status(404).json({ success: false, message: 'Mock OTP mode is disabled' });
    const requests = await userStore.result(userStore.db().from('app_mock_otp_requests')
      .select('challenge_id,phone_number,client_id,user_type,otp_code,created_at,expires_at')
      .gt('expires_at', new Date().toISOString())
      .is('consumed_at', null)
      .order('created_at', { ascending: false })
      .limit(100));
    res.json({ success: true, requests });
  }

  async updateSettings(req, res) {
    try {
      const settings = await settingsStore.updateSettings(req.body);
      console.log(`[Admin] Settings updated:`, settings);
      res.json({ success: true, settings });
    } catch (error) {
      res.status(400).json({ success: false, message: error.message });
    }
  }

  async createResident(req, res) {
    try {
      const resident = await userStore.createResident(req.body);
      res.status(201).json({ success: true, data: resident });
    } catch (error) {
      res.status(400).json({ success: false, message: error.message });
    }
  }

  async updateResident(req, res) {
    try {
      const { webPushEnabled, ...profile } = req.body;
      if (!WEB_PUSH_ENABLED && webPushEnabled !== undefined)
        return res.status(404).json({ success: false, message: 'Web push is disabled' });
      if (webPushEnabled !== undefined && typeof webPushEnabled !== "boolean")
        return res.status(400).json({ success: false, message: "webPushEnabled must be boolean" });
      const updated = await userStore.updateResident(req.params.id, profile);
      if (!updated) {
        return res
          .status(404)
          .json({ success: false, message: "Resident not found" });
      }
      if (typeof webPushEnabled === "boolean")
        await setResidentWebPushEnabled(req.params.id, webPushEnabled);
      res.json({ success: true, data: updated });
    } catch (error) {
      res.status(error.statusCode || 400).json({ success: false, message: error.message });
    }
  }

  async deleteResident(req, res) {
    const deleted = await userStore.deleteResident(req.params.id);
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Resident not found" });
    }
    res.json({ success: true, message: "Resident deleted" });
  }

  async updateResidentCommunications(req, res) {
    const updated = await notificationService.updateCommunicationsEnabled(
      req.params.id,
      req.body.enabled,
    );
    res.json({
      success: true,
      message: `Communications ${req.body.enabled ? "enabled" : "disabled"}`,
      data: updated,
    });
  }

  async addRider(req, res) {
    try {
      const riders = await userStore.addDriver(req.body.driverId, req.body);
      res.status(201).json({ success: true, riders });
    } catch (error) {
      res.status(400).json({ success: false, message: error.message });
    }
  }

  async removeRider(req, res) {
    try {
      const riders = await userStore.removeDriver(req.params.id);
      res.json({ success: true, riders });
    } catch (error) {
      res.status(400).json({ success: false, message: error.message });
    }
  }

  async getRiderEvents(req, res) {
    const rider = await userStore.result(
      userStore.db().from("app_riders").select("id").eq("id", req.params.id).maybeSingle(),
    );
    if (!rider) return res.status(404).json({ success: false, message: "Rider not found" });
    res.json({ success: true, events: await riderOperations.riderEvents(req.params.id, req.query.limit) });
  }

  async getRiderPresence(req, res) {
    const rider = await userStore.result(
      userStore.db().from("app_riders").select("id").eq("id", req.params.id).maybeSingle(),
    );
    if (!rider) return res.status(404).json({ success: false, message: "Rider not found" });
    const presence = req.query.installationId
      ? await riderOperations.riderDevicePresence(req.params.id, req.query.installationId)
      : await riderOperations.riderPresence(req.params.id);
    res.json({ success: true, presence });
  }

  async sendRiderSilentPing(req, res) {
    const rider = await userStore.result(
      userStore.db().from("app_riders").select("id").eq("id", req.params.id).maybeSingle(),
    );
    if (!rider) return res.status(404).json({ success: false, message: "Rider not found" });
    const installationId = String(req.body?.installationId || '');
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(installationId))
      return res.status(400).json({ success: false, message: "A valid installationId is required" });
    const ping = await riderOperations.sendSilentPing(req.params.id, installationId);
    res.status(ping.success ? 202 : 200).json(ping);
  }

  async removeRiderDeviceToken(req, res) {
    const installationId = String(req.body.installationId || "");
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(installationId))
      return res.status(400).json({ success: false, message: "A valid installationId is required" });
    const rider = await userStore.result(
      userStore.db().from("app_riders").select("id").eq("id", req.params.id).maybeSingle(),
    );
    if (!rider) return res.status(404).json({ success: false, message: "Rider not found" });
    await riderOperations.removeDeviceToken(req.params.id, installationId);
    res.json({ success: true, message: "Rider push token removed" });
  }

  async testPush(req, res) {
    const resident = await userStore.getResidentInternalById(req.params.id);
    if (!resident) {
      return res
        .status(404)
        .json({ success: false, message: "Resident not found" });
    }
    const result = await notificationService.sendTestPush(resident, req.body.installationId);
    res.json({ success: result.success, ...result });
  }

  async testWebPush(req, res) {
    if (!WEB_PUSH_ENABLED)
      return res.status(404).json({ success: false, message: 'Web push is disabled' });
    const resident = await userStore.getResidentInternalById(req.params.id);
    if (!resident) {
      return res
        .status(404)
        .json({ success: false, message: "Resident not found" });
    }
    const result = await notificationService.sendTestWebPush(resident);
    console.info(
      `[Admin test web push] success=${result.success === true} sent=${result.sentCount || 0} failed=${result.failedCount || 0} errorCode=${result.error?.code || (result.success ? "none" : "not_sent")}`,
    );
    res.json({ success: result.success, ...result });
  }

  async testCall(req, res) {
    const resident = await userStore.getResidentInternalById(req.params.id);
    if (!resident) {
      return res
        .status(404)
        .json({ success: false, message: "Resident not found" });
    }
    const result = await notificationService.sendTestCall(resident);
    res.json({ success: result.success, ...result });
  }
}

module.exports = new AdminController();
