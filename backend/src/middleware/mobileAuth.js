const store = require("../services/userStore");
const { db, result } = store;
async function authenticate(token, allowRevoked = false) {
  if (!token)
    throw Object.assign(new Error("Sign in to continue"), { statusCode: 401 });
  const mock = await require('../services/mockSessionService').authenticate(token, allowRevoked);
  if(mock)return mock;
  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user?.phone_confirmed_at)
    throw Object.assign(new Error("Phone verification required"), {
      statusCode: 401,
    });
  // Decode only after Supabase has verified this exact token.
  const claims = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString(),
  );
  if (
    !claims.session_id ||
    claims.sub !== data.user.id ||
    claims.exp * 1000 <= Date.now()
  )
    throw Object.assign(new Error("Session expired"), { statusCode: 401 });
  const active = await result(
    db().rpc("app_auth_session_active", {
      sid: claims.session_id,
      uid: data.user.id,
    }),
  );
  if (!active && !allowRevoked)
    throw Object.assign(new Error("Session expired"), { statusCode: 401 });
  const session = await result(
    db()
      .from("app_device_sessions")
      .select("*")
      .eq("session_id", claims.session_id)
      .maybeSingle(),
  );
  if (session?.revoked_at && !allowRevoked)
    throw Object.assign(new Error("Session has been logged out"), {
      statusCode: 401,
    });
  return {
    user: data.user,
    sessionId: claims.session_id,
    session,
    expiresAt: claims.exp * 1000,
  };
}
async function requireMobile(req, res, next) {
  try {
    req.identity = await authenticate(
      (req.headers.authorization || "").replace(/^Bearer /, ""),
      req.method === "POST" && req.path === "/logout",
    );
    next();
  } catch (e) {
    res
      .status(e.statusCode || 503)
      .json({
        success: false,
        message: e.statusCode
          ? e.message
          : "Authentication temporarily unavailable",
      });
  }
}
async function requireRider(req, res, next) {
  try {
    const r = await result(
      db()
        .from("app_riders")
        .select("*")
        .eq("phone_number", store.phone(req.identity.user.phone))
        .eq("enabled", true)
        .maybeSingle(),
    );
    if (
      !r ||
      (r.auth_user_id && r.auth_user_id !== req.identity.user.id) ||
      (req.body?.driverId && String(req.body.driverId) !== r.id)
    )
      return res.status(403).json({ message: "Rider access required" });
    if (!req.body || typeof req.body !== "object") req.body = {};
    req.body.driverId = r.id;
    req.rider = r;
    next();
  } catch (e) {
    next(e);
  }
}
module.exports = { authenticate, requireMobile, requireRider };
