const express = require('express');
const residentController = require('../controllers/residentController');
const notificationService = require('../services/notificationService');
const { handleValidationErrors, asyncHandler } = require('../middleware/errorHandler');
const { body } = require('express-validator');

const router = express.Router();

router.post(
  '/login',
  [
    body('phoneNumber').notEmpty().withMessage('phoneNumber is required'),
    body('password').notEmpty().withMessage('password is required'),
  ],
  handleValidationErrors,
  asyncHandler(residentController.login.bind(residentController))
);

router.post(
  '/check',
  asyncHandler(residentController.check.bind(residentController))
);

router.get(
  '/',
  asyncHandler(residentController.getAll.bind(residentController))
);

router.get(
  '/:id',
  asyncHandler(residentController.getById.bind(residentController))
);

router.post(
  '/:id/fcm-token',
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { fcmToken } = req.body;

    if (!fcmToken) {
      return res.status(400).json({ error: 'FCM token is required' });
    }

    const updated = notificationService.updateResidentFCMToken(id, fcmToken);
    res.status(200).json({
      success: true,
      message: 'FCM token updated successfully',
      data: updated,
    });
  })
);

module.exports = router;
