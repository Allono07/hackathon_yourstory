const router = require("express").Router();
const { asyncHandler } = require("../middleware/errorHandler");
const simAi = require("../services/simAiService");

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 40;
const hitsByIp = new Map();

function rateLimitSimAi(req, res, next) {
  const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
  const now = Date.now();
  const timestamps = (hitsByIp.get(ip) || []).filter((ts) => now - ts < WINDOW_MS);
  if (timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    return res
      .status(429)
      .json({ message: "Too many simulation AI requests. Please wait a minute." });
  }
  timestamps.push(now);
  hitsByIp.set(ip, timestamps);
  if (hitsByIp.size > 500) {
    for (const [key, list] of hitsByIp) {
      if (!list.some((ts) => now - ts < WINDOW_MS)) hitsByIp.delete(key);
    }
  }
  next();
}

router.use(rateLimitSimAi);

router.post(
  "/session",
  asyncHandler(async (req, res) => {
    const role = String(req.body?.role || "resident");
    const data = await simAi.createSimLiveSession(role);
    res.json({ data });
  }),
);

router.post(
  "/chat",
  asyncHandler(async (req, res) => {
    const role = String(req.body?.role || "resident");
    const prompt = req.body?.prompt;
    const simState = req.body?.simState || {};
    const data = await simAi.runSimChat({ role, prompt, simState });
    res.json({ data });
  }),
);

router.post(
  "/triage-photo",
  asyncHandler(async (req, res) => {
    const { imageBase64, mimeType, notes, simState } = req.body || {};
    const data = await simAi.triageSimPhoto({
      imageBase64,
      mimeType,
      notes,
      simState,
    });
    res.json({ data });
  }),
);

module.exports = router;
