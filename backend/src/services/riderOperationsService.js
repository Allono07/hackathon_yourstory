const crypto = require("crypto");
const firebase = require("../config/firebase");
const userStore = require("./userStore");

const EVENT_TYPES = new Set([
  "rider_login",
  "rider_logout",
  "started_location_tracking",
  "stopped_location_tracking",
]);
const ACK_WINDOW_MS = 20_000;

function db() {
  return userStore.db();
}

function result(query) {
  return userStore.result(query);
}

function secretHash(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

async function recordEvent(riderId, eventType, details = {}) {
  if (!riderId || !EVENT_TYPES.has(eventType)) return;
  await result(
    db().from("app_rider_events").insert({
      rider_id: String(riderId),
      event_type: eventType,
      details: details && typeof details === "object" ? details : {},
    }),
  );
}

async function recordEventForPhone(phoneNumber, eventType, details = {}) {
  if (!phoneNumber) return;
  const rider = await result(
    db()
      .from("app_riders")
      .select("id")
      .eq("phone_number", userStore.phone(phoneNumber))
      .eq("enabled", true)
      .maybeSingle(),
  );
  if (rider) await recordEvent(rider.id, eventType, details);
}

async function registerDevice({
  riderId,
  installationId,
  deviceSecret,
  fcmToken,
  platform = "android",
  appVersion = null,
}) {
  if (fcmToken) {
    await result(
      db()
        .from("app_rider_devices")
        .update({ fcm_token: null, updated_at: new Date().toISOString() })
        .eq("fcm_token", fcmToken)
        .neq("installation_id", installationId),
    );
  }
  const now = new Date().toISOString();
  await result(
    db()
      .from("app_rider_devices")
      .upsert(
        {
          installation_id: installationId,
          rider_id: riderId,
          device_secret: secretHash(deviceSecret),
          fcm_token: fcmToken,
          platform,
          app_version: appVersion,
          last_seen_at: now,
          last_ping_status: "not_checked",
          last_ping_error: null,
          updated_at: now,
        },
        { onConflict: "installation_id" },
      ),
  );
  return { registered: true };
}

async function acknowledgePing({ installationId, pingId, deviceSecret }) {
  const device = await result(
    db()
      .from("app_rider_devices")
      .select("device_secret,rider_id,last_ping_id,last_ping_sent_at,last_ping_status")
      .eq("installation_id", installationId)
      .maybeSingle(),
  );
  const provided = Buffer.from(secretHash(deviceSecret || ""));
  const expected = Buffer.from(device?.device_secret || "");
  if (
    !device ||
    !device.last_ping_id ||
    device.last_ping_id !== pingId ||
    device.last_ping_status !== "pending" ||
    Date.now() - Date.parse(device.last_ping_sent_at || 0) > ACK_WINDOW_MS ||
    provided.length !== expected.length ||
    !crypto.timingSafeEqual(provided, expected)
  ) {
    throw Object.assign(new Error("Ping is no longer active"), { statusCode: 404 });
  }
  const now = new Date().toISOString();
  await result(
    db()
      .from("app_rider_devices")
      .update({
        last_seen_at: now,
        last_ping_ack_at: now,
        last_ping_status: "acknowledged",
        last_ping_error: null,
        updated_at: now,
      })
      .eq("installation_id", installationId)
      .eq("last_ping_id", pingId)
      .eq("last_ping_status", "pending"),
  );
  return { success: true };
}

async function riderPresence(riderId) {
  const devices = await result(
    db()
      .from("app_rider_devices")
      .select(
        "installation_id,platform,app_version,last_seen_at,last_ping_id,last_ping_sent_at,last_ping_ack_at,last_ping_status,last_ping_error,fcm_token",
      )
      .eq("rider_id", riderId)
      .order("last_seen_at", { ascending: false }),
  );
  const device = devices[0];
  if (!device) return { registered: false, status: "not_registered" };
  let status = device.last_ping_status;
  if (
    status === "pending" &&
    Date.now() - Date.parse(device.last_ping_sent_at || 0) > ACK_WINDOW_MS
  ) {
    status = "no_response";
    await result(
      db()
        .from("app_rider_devices")
        .update({ last_ping_status: status, updated_at: new Date().toISOString() })
        .eq("installation_id", device.installation_id)
        .eq("last_ping_status", "pending"),
    );
  }
  const { fcm_token: token, ...safeDevice } = device;
  return {
    registered: Boolean(token),
    status,
    lastPingError: device.last_ping_error,
    lastAppSeenAt: device.last_seen_at,
    lastAcknowledgedAt: device.last_ping_ack_at,
    lastPingSentAt: device.last_ping_sent_at,
    device: safeDevice,
  };
}

async function riderDevicePresence(riderId, installationId) {
  const device = await result(
    db().from("app_rider_devices")
      .select("installation_id,platform,app_version,last_seen_at,last_ping_id,last_ping_sent_at,last_ping_ack_at,last_ping_status,last_ping_error,fcm_token")
      .eq("rider_id", riderId).eq("installation_id", installationId).maybeSingle(),
  );
  if (!device) throw Object.assign(new Error("Rider device not found"), { statusCode: 404 });
  let status = device.last_ping_status;
  if (status === "pending" && Date.now() - Date.parse(device.last_ping_sent_at || 0) > ACK_WINDOW_MS) {
    status = "no_response";
    await result(db().from("app_rider_devices").update({ last_ping_status: status, updated_at: new Date().toISOString() })
      .eq("installation_id", installationId).eq("last_ping_status", "pending"));
  }
  const { fcm_token: token, ...safeDevice } = device;
  return { ...safeDevice, registered: Boolean(token), status };
}

async function riderEvents(riderId, limit = 50) {
  return result(
    db()
      .from("app_rider_events")
      .select("id,rider_id,event_type,details,created_at")
      .eq("rider_id", riderId)
      .order("created_at", { ascending: false })
      .limit(Math.max(1, Math.min(100, Number(limit) || 50))),
  );
}

async function riderOverview() {
  const riders = await userStore.getRiders();
  if (!riders.length) return riders;
  const devices = await result(
    db()
      .from("app_rider_devices")
      .select(
        "rider_id,installation_id,platform,app_version,last_seen_at,last_ping_sent_at,last_ping_ack_at,last_ping_status,last_ping_error,fcm_token",
      )
      .in("rider_id", riders.map((rider) => rider.id))
      .order("last_seen_at", { ascending: false }),
  );
  // Keep invalid FCM registrations visible so an admin can review/remove them,
  // but don't render installations whose token was explicitly removed or logged out.
  const visibleDevices = devices.filter(
    (device) => Boolean(device.fcm_token) || device.last_ping_status === "invalid_token",
  );
  const byRider = new Map();
  for (const device of visibleDevices) {
    if (!byRider.has(device.rider_id)) byRider.set(device.rider_id, []);
    byRider.get(device.rider_id).push(device);
  }
  return riders.map((rider) => {
    const riderDevices = byRider.get(rider.id) || [];
    const device = riderDevices[0];
    return {
      ...rider,
      presence: device
        ? {
            registered: Boolean(device.fcm_token),
            platform: device.platform,
            appVersion: device.app_version,
            lastAppSeenAt: device.last_seen_at,
            lastPingSentAt: device.last_ping_sent_at,
            lastAcknowledgedAt: device.last_ping_ack_at,
            status: device.last_ping_status,
            lastPingError: device.last_ping_error,
            installationId: device.installation_id,
            fcmToken: device.fcm_token,
            devices: riderDevices.map((item) => ({
              installationId: item.installation_id,
              platform: item.platform,
              appVersion: item.app_version,
              token: item.fcm_token,
              registered: Boolean(item.fcm_token),
              status: item.last_ping_status,
              statusCode: item.last_ping_error,
              lastAppSeenAt: item.last_seen_at,
              lastAcknowledgedAt: item.last_ping_ack_at,
            })),
          }
        : { registered: false, status: "not_registered" },
    };
  });
}

async function sendSilentPing(riderId, installationId) {
  const device = await result(
    db()
      .from("app_rider_devices")
      .select("installation_id,fcm_token")
      .eq("rider_id", riderId)
      .eq("installation_id", installationId)
      .not("fcm_token", "is", null)
      .order("last_seen_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
  if (!device?.fcm_token)
    throw Object.assign(new Error("No rider app push token is registered"), { statusCode: 409 });

  const pingId = crypto.randomUUID();
  const sentAt = new Date().toISOString();
  await result(
    db()
      .from("app_rider_devices")
      .update({
        last_ping_id: pingId,
        last_ping_sent_at: sentAt,
        last_ping_status: "pending",
        last_ping_error: null,
        updated_at: sentAt,
      })
      .eq("installation_id", device.installation_id),
  );
  try {
    await firebase.messaging().send({
      token: device.fcm_token,
      data: {
        type: "rider_presence_ping",
        pingId,
        installationId: device.installation_id,
      },
      android: { priority: "high", ttl: ACK_WINDOW_MS },
      apns: {
        headers: {
          "apns-push-type": "background",
          "apns-priority": "5",
          "apns-expiration": String(Math.floor(Date.now() / 1000) + 20),
        },
        payload: { aps: { "content-available": 1 } },
      },
    });
    return { success: true, pingId, status: "pending", acknowledgementWindowSeconds: ACK_WINDOW_MS / 1000 };
  } catch (error) {
    const invalid = [
      "messaging/registration-token-not-registered",
      "messaging/invalid-registration-token",
    ].includes(error.code);
    const unregistered = error.code === "messaging/registration-token-not-registered";
    await result(
      db()
        .from("app_rider_devices")
        .update({
          last_ping_status: invalid ? "invalid_token" : "send_failed",
          last_ping_error: String(error.code || "send_failed").slice(0, 120),
          updated_at: new Date().toISOString(),
        })
        .eq("installation_id", device.installation_id)
        .eq("last_ping_id", pingId),
    );
    if (invalid) {
      return {
        success: false,
        pingId,
        status: "invalid_token",
        message: unregistered
          ? "FCM reports this installation is unregistered. The app may have been uninstalled, or its token may have expired. You can remove the token from the rider row."
          : "FCM rejected this push token as invalid. You can remove it from the rider row.",
      };
    }
    throw Object.assign(new Error("Could not send silent push to rider app"), { statusCode: 502 });
  }
}

async function unregisterDevice(riderId, installationId, reason = "removed_by_logout") {
  const rows = await result(db().from("app_rider_devices").update({
    fcm_token: null,
    last_ping_status: "not_checked",
    last_ping_error: reason,
    updated_at: new Date().toISOString(),
  }).eq("rider_id", riderId).eq("installation_id", installationId).select("installation_id"));
  if (!rows.length) throw Object.assign(new Error("Rider device not found"), { statusCode: 404 });
  return { removed: true };
}

async function removeDeviceToken(riderId, installationId) {
  const rows = await result(
    db()
      .from("app_rider_devices")
      .update({
        fcm_token: null,
        last_ping_status: "not_checked",
        last_ping_error: "removed_by_admin",
        updated_at: new Date().toISOString(),
      })
      .eq("rider_id", riderId)
      .eq("installation_id", installationId)
      .select("installation_id"),
  );
  if (!rows.length) throw Object.assign(new Error("Rider device not found"), { statusCode: 404 });
  return { removed: true };
}

module.exports = {
  recordEvent,
  recordEventForPhone,
  registerDevice,
  acknowledgePing,
  riderPresence,
  riderDevicePresence,
  riderEvents,
  riderOverview,
  sendSilentPing,
  removeDeviceToken,
  unregisterDevice,
};
