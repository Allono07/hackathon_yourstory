const { getSupabase } = require("./supabaseService");
const geolib = require("geolib");
function db() {
  const client = getSupabase();
  if (!client) throw new Error("Supabase must be configured");
  return client;
}
async function result(query) {
  const { data, error } = await query;
  if (error)
    throw Object.assign(
      new Error(
        error.code === "23505" ? "Record already exists" : error.message,
      ),
      { statusCode: error.code?.startsWith('23') ? 400 : 503 },
    );
  return data;
}
async function allRows(query) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const page = await result(query().range(offset, offset + 499));
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}
function phone(value) {
  let p = String(value || "").replace(/[\s()-]/g, "");
  if (/^\d{10}$/.test(p)) p = "+91" + p;
  if (!p.startsWith("+")) p = "+" + p;
  if (!/^\+[1-9]\d{7,14}$/.test(p))
    throw Object.assign(new Error("Enter a valid international phone number"), {
      statusCode: 400,
    });
  return p;
}
const fields = {
  name: "name",
  phoneNumber: "phone_number",
  address: "address",
  locality: "locality",
  street: "street",
  lane: "lane",
  pincode: "pincode",
  latitude: "latitude",
  longitude: "longitude",
  notificationPreference: "notification_preference",
  communicationsEnabled: "communications_enabled",
};
function toPublic(r) {
  if (!r) return null;
  const storedPreference = r.notification_preference || "push";
  const nativePushEnabled = ["push", "both"].includes(storedPreference);
  const callsEnabled = r.web_calls_enabled === true || ["call", "both"].includes(storedPreference);
  const notificationPreference = nativePushEnabled
    ? (callsEnabled ? "both" : "push")
    : (callsEnabled ? "call" : "none");
  return {
    id: r.id,
    authUserId: r.auth_user_id,
    webCallsEnabled: callsEnabled,
    ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, k === "notificationPreference" ? notificationPreference : r[v]])),
  };
}
function buildPayload(data) {
  const p = {};
  for (const [key, column] of Object.entries(fields)) {
    if (data[key] === undefined) continue;
    let v = data[key];
    if (key === "phoneNumber") v = phone(v);
    else if (["latitude", "longitude"].includes(key)) {
      if (
        v !== null &&
        (typeof v !== "number" ||
          !Number.isFinite(v) ||
          Math.abs(v) > (key === "latitude" ? 90 : 180))
      )
        throw Object.assign(new Error("Invalid coordinates"), {
          statusCode: 400,
        });
    } else if (key === "communicationsEnabled") {
      if (typeof v !== "boolean")
        throw new Error("communicationsEnabled must be boolean");
    } else {
      if (typeof v !== "string" || v.length > 500)
        throw new Error(`Invalid ${key}`);
      v = v.trim();
    }
    p[column] = v;
  }
  if (p.name !== undefined && (!p.name || p.name.length > 120))
    throw new Error("Name is required (maximum 120 characters)");
  if (
    p.notification_preference &&
    !["push", "call", "both", "none"].includes(p.notification_preference)
  )
    throw new Error("Invalid notification preference");
  if ((p.latitude !== undefined) !== (p.longitude !== undefined))
    throw Object.assign(new Error("Supply latitude and longitude together"), {
      statusCode: 400,
    });
  return p;
}
function payload(data) {
  try {
    return buildPayload(data);
  } catch (e) {
    e.statusCode = 400;
    throw e;
  }
}
class UserStore {
  async getAllResidents({ page = 1, limit = 100, search = "" } = {}) {
    page = Math.max(1, Number(page) || 1);
    limit = Math.min(200, Math.max(1, Number(limit) || 100));
    let q = db()
      .from("app_residents")
      .select("*")
      .order("created_at")
      .range((page - 1) * limit, page * limit - 1);
    if (search) q = q.ilike("name", `%${String(search).replace(/[%_]/g, "")}%`);
    return (await result(q)).map(toPublic);
  }
  async countResidents() {
    const { count, error } = await db()
      .from("app_residents")
      .select("id", { count: "exact", head: true });
    if (error) throw error;
    return count;
  }
  async getResidentById(id) {
    return toPublic(
      await result(
        db().from("app_residents").select("*").eq("id", id).maybeSingle(),
      ),
    );
  }
  async getResidentInternalById(id) {
    return this.getResidentById(id);
  }
  async getResidentByPhone(p) {
    return toPublic(
      await result(
        db()
          .from("app_residents")
          .select("*")
          .eq("phone_number", phone(p))
          .maybeSingle(),
      ),
    );
  }
  async getByAuth(id) {
    return toPublic(
      await result(
        db()
          .from("app_residents")
          .select("*")
          .eq("auth_user_id", id)
          .maybeSingle(),
      ),
    );
  }
  async createResident(data, authUserId = null) {
    const insert = payload(data);
    if (insert.notification_preference !== undefined)
      insert.web_calls_enabled = ["call", "both"].includes(insert.notification_preference);
    const created = toPublic(
      await result(
        db()
          .from("app_residents")
          .insert({ ...insert, auth_user_id: authUserId })
          .select()
          .single(),
      ),
    );
    if (created?.latitude != null && created?.longitude != null) {
      await require("./riderAssignmentService")
        .autoAssignResident(created)
        .catch((error) =>
          console.error("[Resident onboarding] auto-assignment failed:", error.message),
        );
    }
    return created;
  }
  async updateResident(id, data) {
    const old = await this.getResidentById(id);
    if (!old) return null;
    if (
      old.authUserId &&
      data.phoneNumber !== undefined &&
      phone(data.phoneNumber) !== old.phoneNumber
    )
      throw new Error(
        "Verified phone changes require a new OTP verification flow",
      );
    const update = payload(data);
    // The call switch is shared across native, web, and PWA clients. The legacy
    // preference also stores native push, so mirror its call bit to the shared flag.
    if (update.notification_preference !== undefined) {
      update.web_calls_enabled = ["call", "both"].includes(update.notification_preference);
      update.web_call_consent_at = update.web_calls_enabled ? new Date().toISOString() : null;
    }
    const updated = toPublic(
      await result(
        db()
          .from("app_residents")
          .update({ ...update, updated_at: new Date().toISOString() })
          .eq("id", id)
          .select()
          .maybeSingle(),
      ),
    );
    if (
      updated &&
      (update.latitude !== undefined ||
        update.longitude !== undefined ||
        update.locality !== undefined)
    ) {
      await require("./riderAssignmentService")
        .autoAssignResident(updated)
        .catch((error) =>
          console.error("[Resident update] auto-assignment failed:", error.message),
        );
    }
    return updated;
  }
  async claimProfile(user) {
    let r = await this.getByAuth(user.id);
    if (r) return r;
    if (!user.phone || !user.phone_confirmed_at) return null;
    return toPublic(
      await result(
        db()
          .from("app_residents")
          .update({ auth_user_id: user.id })
          .eq("phone_number", phone(user.phone))
          .is("auth_user_id", null)
          .select()
          .maybeSingle(),
      ),
    );
  }
  async deleteResident(id) {
    return (
      (
        await result(
          db().from("app_residents").delete().eq("id", id).select("id"),
        )
      ).length > 0
    );
  }
  async updateCommunicationsEnabled(id, enabled) {
    return this.updateResident(id, { communicationsEnabled: enabled });
  }
  async getRiders() {
    return allRows(() => db().from("app_riders").select("*").order("id"));
  }
  async getDriverIds() {
    return (await this.getRiders()).filter((r) => r.enabled).map((r) => r.id);
  }
  async isValidDriver(id) {
    return !!(await result(
      db()
        .from("app_riders")
        .select("id")
        .eq("id", String(id))
        .eq("enabled", true)
        .maybeSingle(),
    ));
  }
  async addDriver(id, data = {}) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(String(id)))
      throw new Error(
        "Rider ID must contain letters, digits, hyphens or underscores",
      );
    await result(
      db()
        .from("app_riders")
        .insert({
          id: String(id),
          name: String(data.name || "").slice(0, 120),
          phone_number: data.phoneNumber ? phone(data.phoneNumber) : null,
          vehicle_number: String(data.vehicleNumber || "").slice(0, 80),
        }),
    );
    return this.getDriverIds();
  }
  async updateDriver(id, data) {
    const p = {};
    if (data.name !== undefined) p.name = String(data.name).slice(0, 120);
    if (data.phoneNumber !== undefined)
      p.phone_number = phone(data.phoneNumber);
    if (data.vehicleNumber !== undefined)
      p.vehicle_number = String(data.vehicleNumber).slice(0, 80);
    if (data.enabled !== undefined) p.enabled = Boolean(data.enabled);
    return result(
      db().from("app_riders").update(p).eq("id", id).select().single(),
    );
  }
  async removeDriver(id) {
    await result(db().from("app_riders").delete().eq("id", id));
    return this.getDriverIds();
  }
  async findAllResidentsWithinRadius(lat, lng, radius) {
    return (
      await allRows(() =>
        db()
          .rpc("app_nearby_residents", {
            lat: Number(lat),
            lng: Number(lng),
            radius_m: radius,
          })
          .order("id"),
      )
    ).map((r) => ({
      ...toPublic(r),
      distance: geolib.getDistance({ latitude: lat, longitude: lng }, r),
    }));
  }
}
module.exports = new UserStore();
module.exports.allRows = allRows;
module.exports.db = db;
module.exports.result = result;
module.exports.phone = phone;
module.exports.payload = payload;
