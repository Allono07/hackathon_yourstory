const express = require('express');
const { body } = require('express-validator');
const betaController = require('../controllers/betaController');
const { handleValidationErrors, asyncHandler } = require('../middleware/errorHandler');

const router = express.Router();

router.post(
  '/request-otp',
  [
    body('name').trim().notEmpty().withMessage('name is required'),
    body('email').isEmail().withMessage('valid email is required'),
    body('location').trim().notEmpty().withMessage('location is required'),
    body('pincode').trim().notEmpty().withMessage('pincode is required'),
  ],
  handleValidationErrors,
  asyncHandler((req, res) => betaController.requestOtp(req, res))
);

router.post(
  '/resend-otp',
  [body('email').isEmail().withMessage('valid email is required')],
  handleValidationErrors,
  asyncHandler((req, res) => betaController.resendOtp(req, res))
);

router.post(
  '/verify',
  [
    body('email').isEmail().withMessage('valid email is required'),
    body('otp').matches(/^\d{4}$/).withMessage('otp must be a 4-digit code'),
  ],
  handleValidationErrors,
  asyncHandler((req, res) => betaController.verifyOtp(req, res))
);

module.exports = router;
