const express = require('express');
const checkpointController = require('../controllers/checkpointController');
const { checkpointValidationRules } = require('../middleware/validators');
const { handleValidationErrors, asyncHandler } = require('../middleware/errorHandler');

const router = express.Router();

/**
 * Checkpoint Routes
 */

// Get all checkpoints
router.get(
  '/',
  asyncHandler(checkpointController.getAll.bind(checkpointController))
);

// Create checkpoint
router.post(
  '/',
  checkpointValidationRules.create,
  handleValidationErrors,
  asyncHandler(checkpointController.create.bind(checkpointController))
);

// Get checkpoint by ID
router.get(
  '/:id',
  asyncHandler(checkpointController.getById.bind(checkpointController))
);

// Update checkpoint
router.put(
  '/:id',
  asyncHandler(checkpointController.update.bind(checkpointController))
);

// Delete checkpoint
router.delete(
  '/:id',
  asyncHandler(checkpointController.delete.bind(checkpointController))
);

module.exports = router;
