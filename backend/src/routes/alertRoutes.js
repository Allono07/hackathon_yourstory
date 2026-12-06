const express = require('express');
const alertController = require('../controllers/alertController');
const { asyncHandler } = require('../middleware/errorHandler');

const router = express.Router();

/**
 * Alert Routes
 */

// Get recent alerts
router.get(
  '/recent',
  asyncHandler(alertController.getRecent.bind(alertController))
);

// Get alerts by driver
router.get(
  '/driver/:driverId',
  asyncHandler(alertController.getByDriver.bind(alertController))
);

// Get alerts by checkpoint
router.get(
  '/checkpoint/:checkpointId',
  asyncHandler(alertController.getByCheckpoint.bind(alertController))
);

// Delete a specific alert
router.delete(
  '/:id',
  asyncHandler(alertController.deleteAlert.bind(alertController))
);

// Delete all alerts
router.delete(
  '/',
  asyncHandler(alertController.deleteAll.bind(alertController))
);

// Delete old alerts
router.post(
  '/cleanup',
  asyncHandler(alertController.deleteOld.bind(alertController))
);

module.exports = router;
