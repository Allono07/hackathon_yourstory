const router = require("express").Router();
const { requireMobile } = require("../middleware/mobileAuth");
const { asyncHandler } = require("../middleware/errorHandler");
const store = require("../services/userStore");
const { WEB_PUSH_ENABLED } = require("../config/constants");
const { db, result } = store;
router.use(requireMobile);
router.get(
  "/",
  asyncHandler(async (req, res) =>
    res.json({ data: await store.claimProfile(req.identity.user) }),
  ),
);
router.get(
  "/notifications",
  asyncHandler(async (req, res) => {
    const resident = await store.getByAuth(req.identity.user.id);
    if (!resident)
      return res.status(404).json({ message: "Complete your profile first" });
    const ai = require("../services/aiPilotService");
    res.json({ data: await ai.residentNotificationCenter(resident) });
  }),
);
router.post(
  "/profile",
  asyncHandler(async (req, res) => {
    const existing = await store.claimProfile(req.identity.user);
    if (existing)
      return res.status(409).json({ message: "Profile already exists" });
    const { phoneNumber, communicationsEnabled, ...input } = req.body;
    if (
      !input.name ||
      !input.address ||
      !input.locality ||
      !input.street ||
      !/^\d{6}$/.test(input.pincode || "") ||
      input.latitude == null ||
      input.longitude == null
    )
      return res
        .status(400)
        .json({
          message:
            "Name, address, locality, street, six-digit PIN code and collection coordinates are required",
        });
    const data = await store.createResident(
      { ...input, phoneNumber: store.phone(req.identity.user.phone) },
      req.identity.user.id,
    );
    res.status(201).json({ data });
  }),
);
router.patch(
  "/profile",
  asyncHandler(async (req, res) => {
    const r = await store.getByAuth(req.identity.user.id);
    if (!r)
      return res.status(404).json({ message: "Complete your profile first" });
    const { phoneNumber, communicationsEnabled, ...input } = req.body;
    res.json({ data: await store.updateResident(r.id, input) });
  }),
);
router.put('/web-calls', asyncHandler(async (req, res) => {
  if (typeof req.body.enabled !== 'boolean') return res.status(400).json({message:'enabled must be boolean'});
  const resident = await store.getByAuth(req.identity.user.id);
  if (!resident) return res.status(404).json({message:'Complete your profile first'});
  const nativePushEnabled = ['push', 'both'].includes(resident.notificationPreference || 'push');
  const notificationPreference = nativePushEnabled
    ? (req.body.enabled ? 'both' : 'push')
    : (req.body.enabled ? 'call' : 'none');
  await result(db().from('app_residents').update({
    web_calls_enabled: req.body.enabled,
    notification_preference: notificationPreference,
    web_call_consent_at: req.body.enabled ? new Date().toISOString() : null,
  }).eq('id', resident.id));
  res.json({data: await store.getResidentById(resident.id)});
}));
router.get('/web-push', asyncHandler(async (req, res) => {
  if (!WEB_PUSH_ENABLED) return res.status(404).json({message:'Web push is disabled'});
  const installationId = req.query.installationId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(installationId || ''))
    return res.status(400).json({message:'Invalid browser installation ID'});
  const resident = await store.getByAuth(req.identity.user.id);
  if (!resident) return res.status(404).json({message:'Complete your profile first'});
  const rows = await store.result(store.db().from('app_web_push_subscriptions')
    .select('resident_id,push_enabled').eq('installation_id', installationId).maybeSingle());
  if (rows && rows.resident_id !== resident.id) {
    await store.result(store.db().from('app_web_push_subscriptions')
      .update({resident_id:resident.id,auth_user_id:req.identity.user.id,fcm_token:null,push_enabled:false,updated_at:new Date().toISOString()})
      .eq('installation_id',installationId));
  }
  res.json({enabled: rows?.resident_id === resident.id && rows?.push_enabled === true});
}));
router.put('/web-push', asyncHandler(async (req, res) => {
  if (!WEB_PUSH_ENABLED) return res.status(404).json({message:'Web push is disabled'});
  const {installationId, enabled, fcmToken = null} = req.body;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(installationId || '') || typeof enabled !== 'boolean' ||
      (fcmToken !== null && (typeof fcmToken !== 'string' || fcmToken.length > 4096)) || (enabled && !fcmToken))
    return res.status(400).json({message:'Invalid browser push registration'});
  const resident = await store.getByAuth(req.identity.user.id);
  if (!resident) return res.status(404).json({message:'Complete your profile first'});
  const existing = await store.result(store.db().from('app_web_push_subscriptions')
    .select('fcm_token').eq('installation_id', installationId).eq('resident_id', resident.id).maybeSingle());
  if (enabled) await store.result(store.db().from('app_web_push_subscriptions')
    .update({fcm_token:null,push_enabled:false,updated_at:new Date().toISOString()})
    .eq('fcm_token', fcmToken).neq('installation_id', installationId));
  await store.result(store.db().from('app_web_push_subscriptions').upsert({
    installation_id:installationId, resident_id:resident.id,
    auth_user_id:req.identity.user.id, fcm_token:enabled ? fcmToken : (existing?.fcm_token || null),
    push_enabled:enabled, updated_at:new Date().toISOString(),
  }, {onConflict:'installation_id'}));
  res.json({enabled});
}));
router.put(
  "/devices/:installationId",
  asyncHandler(async (req, res) => {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        req.params.installationId,
      )
    )
      return res.status(400).json({ message: "Invalid installation ID" });
    const { fcmToken = null, pushEnabled = false } = req.body;
    if (
      (fcmToken !== null &&
        (typeof fcmToken !== "string" || fcmToken.length > 4096)) ||
      typeof pushEnabled !== "boolean"
    )
      return res.status(400).json({ message: "Invalid device registration" });
    // Never resurrect an explicitly revoked session, even during concurrent refresh/logout.
    const row = {
      session_id: req.identity.sessionId,
      auth_user_id: req.identity.user.id,
      installation_id: req.params.installationId,
    };
    await result(
      db()
        .from("app_device_sessions")
        .upsert(
          {
            ...row,
            expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
          },
          { onConflict: "session_id", ignoreDuplicates: true },
        ),
    );
    if (fcmToken)
      await result(
        db()
          .from("app_device_sessions")
          .update({ fcm_token: null, push_enabled: false })
          .eq("fcm_token", fcmToken)
          .neq("session_id", req.identity.sessionId),
      );
    const updated = await result(
      db()
        .from("app_device_sessions")
        .update({
          fcm_token: fcmToken,
          push_enabled: pushEnabled,
          last_seen_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
        })
        .eq("session_id", req.identity.sessionId)
        .eq("auth_user_id", req.identity.user.id)
        .is("revoked_at", null)
        .select("session_id"),
    );
    if (!updated.length)
      return res.status(401).json({ message: "Session revoked" });
    res.json({ success: true });
  }),
);
router.post(
  "/logout",
  asyncHandler(async (req, res) => {
    if(req.identity.mock)await require('../services/mockSessionService').revoke(req.identity.sessionId);
    // A tombstone prevents an in-flight registration from re-enabling notifications.
    await result(
      db()
        .from("app_device_sessions")
        .upsert({
          session_id: req.identity.sessionId,
          auth_user_id: req.identity.user.id,
          installation_id:
            req.identity.session?.installation_id || req.identity.sessionId,
          revoked_at: new Date().toISOString(),
          expires_at: new Date().toISOString(),
          fcm_token: null,
          push_enabled: false,
        }),
    );
    require("../utils/websocketManager")
      .getIO()
      ?.in(`session:${req.identity.sessionId}`)
      .disconnectSockets(true);
    res.json({ success: true });
  }),
);
module.exports = router;
