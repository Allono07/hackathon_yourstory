const firebase = require("../config/firebase");
const userStore = require("./userStore");
const notificationLogger = require("../utils/notificationLogger");
const { createTwilioClient } = require("../utils/twilioClientFactory");
const {
  TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN,
  TWILIO_PHONE_NUMBER,
  ALERT_COOLDOWN,
  WEB_PUSH_ENABLED,
} = require("../config/constants");

function maskToken(token) {
  if (!token) return "(none)";
  if (token.length <= 16) return `${token.slice(0, 4)}...`;
  return `${token.slice(0, 12)}...${token.slice(-6)}`;
}

function maskPhone(phone) {
  if (!phone) return "(none)";
  if (phone.length <= 4) return "****";
  return `${phone.slice(0, 2)}****${phone.slice(-4)}`;
}

class NotificationService {
  constructor() {
    this.notificationCooldown = new Map();
    this.COOLDOWN_MINUTES = ALERT_COOLDOWN;

    if (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN) {
      this.twilioClient = createTwilioClient(
        TWILIO_ACCOUNT_SID,
        TWILIO_AUTH_TOKEN,
      );
    } else {
      console.warn(
        "⚠️  Twilio credentials missing. Automated calls will be disabled.",
      );
    }
  }

  isOnCooldown(residentId) {
    const lastNotified = this.notificationCooldown.get(residentId);
    if (!lastNotified) {
      return { active: false };
    }

    const elapsedMs = Date.now() - lastNotified;
    const cooldownMs = this.COOLDOWN_MINUTES * 60 * 1000;

    if (elapsedMs < cooldownMs) {
      return {
        active: true,
        remainingMs: cooldownMs - elapsedMs,
        lastNotifiedAt: new Date(lastNotified).toISOString(),
      };
    }

    return { active: false };
  }

  /**
   * Send proximity alert to a resident based on their notification preference.
   * @returns {{ sent: boolean, skippedReason?: string }}
   */
  async eligible(resident) {
    const current = await userStore.getResidentById(resident.id);
    if (
      !require("./settingsStore").isCommunicationsComputingEnabled() ||
      !current?.communicationsEnabled ||
      !current.authUserId
    )
      return { current, sessions: [], webPush: [] };
    const sessions = await userStore.result(
      userStore.db().rpc("app_active_devices", { uid: current.authUserId }),
    );
    const webPush = WEB_PUSH_ENABLED ? await userStore.result(userStore.db()
      .from("app_web_push_subscriptions").select("installation_id,fcm_token")
      .eq("resident_id", current.id).eq("push_enabled", true).not("fcm_token", "is", null)) : [];
    if(process.env.AUTH_MOCK_OTP_ENABLED !== 'true' && sessions.length){
      const mockRows=await userStore.result(userStore.db().from('app_mock_sessions').select('id').in('id',sessions.map(s=>s.session_id)));
      const mockIds=new Set(mockRows.map(s=>s.id));
      return {current,sessions:sessions.filter(s=>!mockIds.has(s.session_id)),webPush};
    }
    return { current, sessions, webPush };
  }

  async sendProximityAlert(resident, driverId, distance) {
    let { current, sessions, webPush } = await this.eligible(resident);
    const mobilePreference = current?.notificationPreference || "push";
    const hasMobilePush = ["push", "both"].includes(mobilePreference) && sessions.some(s => s.push_enabled && s.fcm_token);
    const hasMobileCall = ["call", "both"].includes(mobilePreference) && sessions.length > 0;
    const hasWebPush = webPush.some(s => s.fcm_token);
    const hasWebCall = current?.communicationsEnabled === true && current?.webCallsEnabled === true;
    if (!hasMobilePush && !hasMobileCall && !hasWebPush && !hasWebCall)
      return { sent: false, skippedReason: "logged_out_or_disabled" };
    const claimed = await userStore.result(
      userStore.db().rpc("app_claim_alert", {
        resident: resident.id,
        cooldown_seconds: Math.max(1, this.COOLDOWN_MINUTES * 60),
      }),
    );
    if (!claimed) return { sent: false, skippedReason: "cooldown" };
    let sent = false;
    for (const session of sessions) {
      const fresh = await this.eligible(resident);
      if (!["push", "both"].includes(fresh.current?.notificationPreference))
        break;
      const active = fresh.sessions.find(
        (s) => s.session_id === session.session_id,
      );
      if (!active?.push_enabled || !active.fcm_token) continue;
      const r = await this.sendPushNotification(
        { ...fresh.current, fcmToken: active.fcm_token },
        driverId,
        distance,
      );
      sent = sent || r.success;
      await this.recordDelivery(resident.id, driverId, "push", r);
    }
    for (const subscription of webPush) {
      const fresh = await this.eligible(resident);
      if (!fresh.current?.communicationsEnabled)
        break;
      const active = fresh.webPush.find(s => s.installation_id === subscription.installation_id);
      if (!active?.fcm_token) continue;
      const r = await this.sendWebPushNotification(fresh.current, active.fcm_token, driverId, distance);
      sent = sent || r.success;
      await this.recordDelivery(resident.id, driverId, "web_push", r);
    }
    const fresh = await this.eligible(resident);
    if (
      fresh.current?.communicationsEnabled &&
      require("./settingsStore").isCommunicationsComputingEnabled() &&
      (fresh.current.webCallsEnabled || (fresh.sessions.length &&
      ["call", "both"].includes(fresh.current.notificationPreference)))
    ) {
      const r = await this.makeAutomatedCall(
        fresh.current.phoneNumber,
        distance,
        fresh.current.name,
      );
      sent = sent || r.success;
      await this.recordDelivery(resident.id, driverId, "call", r);
    }
    return { sent };
  }
  async recordDelivery(residentId, driverId, channel, r) {
    await userStore.result(
      userStore
        .db()
        .from("app_notification_deliveries")
        .insert({
          resident_id: residentId,
          rider_id: driverId == null ? null : String(driverId),
          channel,
          status: r.status || (r.success ? "accepted" : "failed"),
          detail: r.response || r.error || null,
        }),
    );
  }

  formatVehicleForSpeech(vehicleNumber) {
    const clean = String(vehicleNumber || "").trim().toUpperCase();
    if (!clean) return "";
    return clean
      .replace(/[-_]+/g, " ")
      .replace(/([A-Z])(?=[A-Z0-9])/g, "$1 ")
      .replace(/(\d)(?=[A-Z])/g, "$1 ")
      .replace(/\s+/g, " ")
      .trim();
  }

  async getRiderVehicleNumber(driverId) {
    if (!driverId) return "";
    try {
      const row = await userStore.result(
        userStore
          .db()
          .from("app_riders")
          .select("vehicle_number")
          .eq("id", String(driverId))
          .maybeSingle(),
      );
      return String(row?.vehicle_number || "").trim();
    } catch (_) {
      return "";
    }
  }

  buildSpokenAlertText(resident, distance, vehicleNumber = "") {
    const meters = Math.max(0, Math.round(Number(distance) || 0));
    const readableVehicle = this.formatVehicleForSpeech(vehicleNumber);
    const place = [resident?.street, resident?.locality]
      .map((value) => String(value || "").trim())
      .find(Boolean);
    const parts = [`TrashBuddy is ${meters} meters away`];
    if (readableVehicle) parts.push(`vehicle number ${readableVehicle}`);
    if (place) parts.push(`near ${place}`);
    return `${parts.join(", ")}.`;
  }

  async sendPushNotification(resident, driverId, distance) {
    const meters = Math.max(0, Math.round(Number(distance) || 0));
    const vehicleNumber =
      String(resident?.vehicleNumber || "").trim() ||
      (await this.getRiderVehicleNumber(driverId));
    const spokenText = this.buildSpokenAlertText(resident, distance, vehicleNumber);
    const message = {
      data: {
        type: "waste_collection_street_alert",
        title: "Waste Collection Vehicle Nearby",
        body: `Waste collection vehicle is ${meters}m away`,
        street: resident.street || "",
        locality: resident.locality || "",
        area: resident.address || "",
        distanceMeters: String(meters),
        vehicleNumber,
        spokenText,
        driverId: driverId.toString(),
        timestamp: new Date().toISOString(),
      },
      token: resident.fcmToken,
    };

    console.log(`  [FCM] Sending to ${resident.name} (${resident.id})`);
    console.log(`  [FCM] Token: ${maskToken(resident.fcmToken)}`);

    try {
      const response = await firebase.messaging().send(message);
      console.log(`  [FCM] Success — messageId: ${response}`);
      return { success: true, response: { messageId: response } };
    } catch (err) {
      const errorDetail = {
        code: err.code || "unknown",
        message: err.message,
      };
      console.error(`  [FCM] Failed — ${JSON.stringify(errorDetail)}`);
      if (
        err.code === "messaging/invalid-registration-token" ||
        err.code === "messaging/registration-token-not-registered"
      ) {
        console.log(`  [FCM] Clearing invalid token for ${resident.id}`);
        await userStore.result(
          userStore
            .db()
            .from("app_device_sessions")
            .update({ fcm_token: null, push_enabled: false })
            .eq("fcm_token", resident.fcmToken),
        );
      }
      return { success: false, error: errorDetail };
    }
  }

  async sendWebPushNotification(resident, token, driverId, distance, { test = false } = {}) {
    const title = test ? "TrashBuddy test notification" : "Waste collection vehicle nearby";
    const body = test
      ? "Web push notifications are working on this browser."
      : `Waste collection vehicle is ${Math.round(distance)}m away`;
    try {
      const response = await firebase.messaging().send({
        data: {
          type: "waste_collection_street_alert",
          title,
          body,
          street: resident.street || "",
          area: resident.address || "",
          driverId: String(driverId),
          timestamp: new Date().toISOString(),
        },
        webpush: {
          notification: {
            title,
            body,
            icon: "/resident/icons/icon-192.png",
            badge: "/resident/icons/icon-192.png",
            tag: test ? "trashbuddy-web-push-test" : `collection-${driverId}`,
          },
          fcmOptions: { link: "/resident/" },
        },
        token,
      });
      return { success: true, response: { messageId: response } };
    } catch (err) {
      const errorDetail = { code: err.code || "unknown", message: err.message };
      console.error(`  [FCM web push] Failed — ${JSON.stringify(errorDetail)}`);
      if (["messaging/invalid-registration-token", "messaging/registration-token-not-registered"].includes(err.code)) {
        await userStore.result(userStore.db().from("app_web_push_subscriptions")
          // Keep the resident's opt-in intent. The PWA refreshes the FCM token
          // when it next opens; turning the preference off here prevented that
          // recovery path from running after Firebase invalidated a token.
          .update({ fcm_token: null, updated_at: new Date().toISOString() })
          .eq("fcm_token", token));
      }
      return { success: false, error: errorDetail };
    }
  }

  async makeAutomatedCall(
    phoneNumber,
    distance,
    residentName = "",
    customMessage,
  ) {
    if (!this.twilioClient) {
      console.log("  [Call] Skipped — Twilio not configured");
      return { success: false, error: { message: "Twilio not configured" } };
    }

    try {
      let formattedNumber = phoneNumber;
      if (/^\d{10}$/.test(phoneNumber)) {
        formattedNumber = `+91${phoneNumber}`;
      } else if (!phoneNumber.startsWith("+")) {
        formattedNumber = `+${phoneNumber}`;
      }

      const sayText =
        customMessage ||
        `Hello. This is an automated alert from Trash Buddy. The waste collection vehicle is nearby, approximately ${Math.round(distance)} meters away. Please have your waste ready.`;

      console.log(
        `  [Call] Calling ${residentName || "resident"} at ${formattedNumber} (raw: ${phoneNumber})`,
      );

      const call = await this.twilioClient.calls.create({
        twiml: `<Response><Say>${sayText}</Say></Response>`,
        to: formattedNumber,
        from: TWILIO_PHONE_NUMBER,
      });

      const response = {
        sid: call.sid,
        status: call.status,
        to: call.to,
        from: call.from,
      };
      console.log(`  [Call] Success — ${JSON.stringify(response)}`);
      return { success: true, response };
    } catch (error) {
      const errorDetail = {
        code: error.code || "unknown",
        message: error.message,
      };
      console.error(`  [Call] Failed — ${JSON.stringify(errorDetail)}`);
      return { success: false, error: errorDetail };
    }
  }

  async updateCommunicationsEnabled(id, enabled) {
    return userStore.updateCommunicationsEnabled(id, enabled);
  }
  async sendTestPush(resident, installationId) {
    const { current, sessions } = await this.eligible(resident);
    const session = sessions.find((s) =>
      s.push_enabled && s.fcm_token && s.installation_id === installationId,
    );
    if (!session)
      return {
        success: false,
        error: { message: "This device has no active enabled app push token" },
      };
    return this.sendPushNotification(
      { ...current, fcmToken: session.fcm_token },
      "admin-test",
      30,
    );
  }
  async sendTestWebPush(resident) {
    if (!WEB_PUSH_ENABLED)
      return { success: false, error: { message: "Web push is disabled by backend configuration" } };
    const current = await userStore.getResidentById(resident.id);
    if (!current?.authUserId)
      return {
        success: false,
        error: { message: "Resident has not signed in to the website" },
      };
    if (!current.communicationsEnabled)
      return {
        success: false,
        error: { message: "Resident communications are disabled" },
      };
    const subscriptions = await userStore.result(
      userStore
        .db()
        .from("app_web_push_subscriptions")
        .select("installation_id,fcm_token")
        .eq("resident_id", current.id)
        .eq("push_enabled", true)
        .not("fcm_token", "is", null),
    );
    if (!subscriptions.length)
      return {
        success: false,
        error: { message: "No browser has web push enabled for this resident" },
      };

    const results = await Promise.all(
      subscriptions.map((subscription) =>
        this.sendWebPushNotification(current, subscription.fcm_token, "admin-test", 30, { test: true }),
      ),
    );
    const sentCount = results.filter((result) => result.success).length;
    return {
      success: sentCount > 0,
      sentCount,
      failedCount: results.length - sentCount,
      ...(sentCount ? {} : { error: results.find((result) => result.error)?.error }),
    };
  }
  async sendTestCall(resident) {
    const { current, sessions } = await this.eligible(resident);
    if (!require("./settingsStore").isCommunicationsComputingEnabled())
      return {
        success: false,
        error: { message: "Automated calls are paused globally" },
      };
    if (!current?.communicationsEnabled)
      return {
        success: false,
        error: { message: "Resident communications are disabled" },
      };

    // Match live-call eligibility: web/PWA call consent is global to the
    // resident and does not require an active browser/app session. Native
    // call preference still requires an active device session.
    const webCallEnabled = current.webCallsEnabled === true;
    const mobileCallEnabled =
      sessions.length > 0 &&
      ["call", "both"].includes(current.notificationPreference);
    if (!webCallEnabled && !mobileCallEnabled)
      return {
        success: false,
        error: { message: "Calls are disabled for this resident" },
      };
    return this.makeAutomatedCall(current.phoneNumber, 30, current.name);
  }

  async hasPushEligibleToken(resident) {
    const { current, sessions, webPush = [] } = await this.eligible(resident);
    if (!current?.communicationsEnabled) return false;
    return (
      sessions.some((s) => s.push_enabled && s.fcm_token) ||
      webPush.some((w) => w.fcm_token)
    );
  }

  async sendResidentPushAlert(resident, { type, title, body, streetName = "", reason = "", driverId = "" }) {
    const cleanTitle = String(title || "TrashBuddy update");
    const cleanBody = String(body || "");
    const cleanDriverId = String(driverId || "");
    const timestamp = new Date().toISOString();
    const rawType = String(type || "waste_route_issue");
    const storedType =
      cleanDriverId === "admin-broadcast" && rawType === "waste_route_issue"
        ? "waste_admin_broadcast"
        : rawType;
    try {
      const { current, sessions, webPush = [] } = await this.eligible(resident);
      const streetValue = String(streetName || current?.street || "");
      const detailPayload = {
        type: storedType,
        title: cleanTitle,
        body: cleanBody,
        street: streetValue,
        reason: String(reason || ""),
        driverId: cleanDriverId,
        timestamp,
      };
      const recordStatus = async (status, deliveredCount, attemptedCount) => {
        if (!current?.id) return;
        try {
          await this.recordDelivery(
            current.id,
            cleanDriverId || (storedType === "waste_admin_broadcast" ? "admin" : ""),
            storedType,
            {
              success: status === "accepted",
              status,
              response: {
                ...detailPayload,
                deliveredCount,
                attemptedCount,
              },
            },
          );
        } catch (_) {}
      };

      if (!current?.communicationsEnabled) {
        await recordStatus("skipped", 0, 0);
        return { sent: false, count: 0 };
      }
      const mobileTokens = sessions
        .filter((s) => s.push_enabled && s.fcm_token)
        .map((s) => s.fcm_token);
      const webTokens = webPush.map((w) => w.fcm_token).filter(Boolean);
      const tokens = Array.from(new Set([...mobileTokens, ...webTokens]));
      if (!tokens.length) {
        await recordStatus("no_device", 0, 0);
        return { sent: false, count: 0 };
      }

      const results = await Promise.allSettled(
        tokens.map((token) =>
          firebase.messaging().send({
            data: {
              type: rawType,
              title: cleanTitle,
              body: cleanBody,
              street: streetValue,
              reason: String(reason || ""),
              driverId: cleanDriverId,
              timestamp,
            },
            notification: { title: cleanTitle, body: cleanBody },
            android: {
              priority: "high",
              notification: {
                channelId: "service_updates_channel",
                sound: "default",
              },
            },
            webpush: {
              notification: {
                title: cleanTitle,
                body: cleanBody,
                icon: "/resident/icons/icon-192.png",
                badge: "/resident/icons/icon-192.png",
                tag: rawType || "trashbuddy-update",
              },
              fcmOptions: { link: "/resident/" },
            },
            token,
          }),
        ),
      );
      const count = results.filter((r) => r.status === "fulfilled").length;
      await recordStatus(count > 0 ? "accepted" : "failed", count, tokens.length);
      return { sent: count > 0, count };
    } catch (_) {
      return { sent: false, count: 0 };
    }
  }

  async sendRouteIssueNotification(resident, driverId, streetName, reason, customTitle = "") {
    const title = String(customTitle || "").trim() || `Collection delay on ${streetName || "your street"}`;
    const body = reason
      ? `BBMP collection update: ${reason}`
      : "Collection for your street was delayed due to a route issue.";
    return this.sendResidentPushAlert(resident, {
      type: "waste_route_issue",
      title,
      body,
      streetName,
      reason,
      driverId,
    });
  }

  async sendCollectionCompletedNotification(resident, driverId, streetName, note = "") {
    const label = streetName || "your street";
    const title = `Waste collected on ${label}`;
    const body = note
      ? `BBMP collection completed on ${label}: ${note}`
      : `Your assigned BBMP vehicle has completed waste collection on ${label}.`;
    return this.sendResidentPushAlert(resident, {
      type: "waste_collection_completed",
      title,
      body,
      streetName: label,
      reason: note,
      driverId,
    });
  }
}
module.exports = new NotificationService();
