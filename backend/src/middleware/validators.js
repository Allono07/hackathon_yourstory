const { body } = require('express-validator');

/**
 * Validation rules for resident endpoints
 */
const residentValidationRules = {
  create: [
    body('id').notEmpty().withMessage('id is required'),
    body('name').notEmpty().withMessage('name is required'),
    body('latitude')
      .optional({ nullable: true })
      .isFloat({ min: -90, max: 90 })
      .withMessage('latitude must be a float between -90 and 90'),
    body('longitude')
      .optional({ nullable: true })
      .isFloat({ min: -180, max: 180 })
      .withMessage('longitude must be a float between -180 and 180'),
    body('pincode')
      .optional({ nullable: true })
      .isString()
      .isLength({ min: 3, max: 12 })
      .withMessage('pincode looks invalid'),
  ],
};

/**
 * Validation rules for checkpoint endpoints
 */
const checkpointValidationRules = {
  create: [
    body('name').notEmpty().withMessage('name is required'),
    body('latitude')
      .isFloat({ min: -90, max: 90 })
      .withMessage('latitude must be a float between -90 and 90'),
    body('longitude')
      .isFloat({ min: -180, max: 180 })
      .withMessage('longitude must be a float between -180 and 180'),
    body('radius')
      .optional()
      .isInt({ min: 1 })
      .withMessage('radius must be a positive integer'),
  ],
};

/**
 * Validation rules for driver location endpoints
 */
const driverLocationValidationRules = {
  update: [
    body('driverId').notEmpty().withMessage('driverId is required'),
    body('latitude')
      .isFloat({ min: -90, max: 90 })
      .withMessage('latitude must be a float between -90 and 90'),
    body('longitude')
      .isFloat({ min: -180, max: 180 })
      .withMessage('longitude must be a float between -180 and 180'),
    body('speed').optional().isFloat({ min: 0 }).withMessage('speed must be non-negative'),
    body('heading').optional().isFloat({ min: 0, max: 360 }).withMessage('heading must be between 0 and 360'),
  ],
  stop: [
    body('driverId').notEmpty().withMessage('driverId is required'),
  ],
};

module.exports = {
  residentValidationRules,
  checkpointValidationRules,
  driverLocationValidationRules,
};
