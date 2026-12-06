const checkpointService = require('../services/checkpointService');

/**
 * Checkpoint Controller - handles HTTP requests for checkpoints
 */
class CheckpointController {
  /**
   * Get all checkpoints
   */
  async getAll(req, res) {
    const checkpoints = await checkpointService.getAllCheckpoints();
    res.json(checkpoints);
  }

  /**
   * Create a new checkpoint
   */
  async create(req, res) {
    const checkpoint = await checkpointService.createCheckpoint(req.body);
    res.json(checkpoint);
  }

  /**
   * Get checkpoint by ID
   */
  async getById(req, res) {
    const checkpoint = await checkpointService.getCheckpointById(req.params.id);
    
    if (!checkpoint) {
      return res.status(404).json({ error: 'Checkpoint not found' });
    }
    
    res.json(checkpoint);
  }

  /**
   * Update checkpoint
   */
  async update(req, res) {
    const checkpoint = await checkpointService.updateCheckpoint(req.params.id, req.body);
    
    if (!checkpoint) {
      return res.status(404).json({ error: 'Checkpoint not found' });
    }
    
    res.json(checkpoint);
  }

  /**
   * Delete checkpoint
   */
  async delete(req, res) {
    const deleted = await checkpointService.deleteCheckpoint(req.params.id);
    
    if (!deleted) {
      return res.status(404).json({ error: 'Checkpoint not found' });
    }
    
    res.json({ success: true, message: 'Checkpoint deleted' });
  }
}

module.exports = new CheckpointController();
