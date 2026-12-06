const express = require("express");
const driverController = require("../controllers/driverController");
const { driverLocationValidationRules } = require("../middleware/validators");
const {
  handleValidationErrors,
  asyncHandler,
} = require("../middleware/errorHandler");

const router = express.Router();
const { requireMobile, requireRider } = require("../middleware/mobileAuth");
const riderOperations = require("../services/riderOperationsService");

router.post('/identity', requireMobile, requireRider, asyncHandler(async (req, res) => {
  const { id, name, phone_number, vehicle_number } = req.rider;
  res.json({ data: { id, name, phoneNumber: phone_number, vehicleNumber: vehicle_number } });
}));

router.post('/device', requireMobile, requireRider, asyncHandler(async (req, res) => {
  const { installationId, deviceSecret, fcmToken, platform = 'android', appVersion = null } = req.body;
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(installationId || '') ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(deviceSecret || '') ||
      typeof fcmToken !== 'string' || fcmToken.length < 40 || fcmToken.length > 4096 ||
      !['android','ios'].includes(platform))
    return res.status(400).json({message:'Invalid rider device registration'});
  await riderOperations.registerDevice({
    riderId:req.rider.id, installationId, deviceSecret, fcmToken, platform,
    appVersion:typeof appVersion === 'string' ? appVersion.slice(0,40) : null,
  });
  res.json({success:true});
}));

router.post('/device/unregister', requireMobile, requireRider, asyncHandler(async (req, res) => {
  const installationId = String(req.body?.installationId || '');
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(installationId))
    return res.status(400).json({message:'Invalid rider installation ID'});
  await riderOperations.unregisterDevice(req.rider.id, installationId, 'removed_by_logout');
  res.json({success:true});
}));

router.post('/presence/ack', asyncHandler(async (req, res) => {
  const { installationId, pingId, deviceSecret } = req.body || {};
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(installationId || '') ||
      !/^[0-9a-f-]{36}$/i.test(pingId || '') ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(deviceSecret || ''))
    return res.status(400).json({message:'Invalid rider presence response'});
  res.json(await riderOperations.acknowledgePing({installationId,pingId,deviceSecret}));
}));

router.post(
  "/update",
  requireMobile,
  requireRider,
  driverLocationValidationRules.update,
  handleValidationErrors,
  asyncHandler(driverController.updateLocation.bind(driverController)),
);

router.post(
  "/stop",
  requireMobile,
  requireRider,
  driverLocationValidationRules.stop,
  handleValidationErrors,
  asyncHandler(driverController.stop.bind(driverController)),
);

router.get(
  "/status",
  requireMobile,
  asyncHandler(driverController.getStatus.bind(driverController)),
);

module.exports = router;
