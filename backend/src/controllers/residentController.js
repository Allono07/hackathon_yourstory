const residentService = require('../services/residentService');

/**
 * Resident Controller — in-memory users only.
 */
class ResidentController {
  async login(req, res) {
    const { phoneNumber, password } = req.body;

    if (!phoneNumber || !password) {
      return res.status(400).json({
        success: false,
        message: 'phoneNumber and password are required',
      });
    }

    const resident = residentService.login(phoneNumber, password);
    if (!resident) {
      return res.status(401).json({
        success: false,
        message: 'Invalid phone number or password',
      });
    }

    res.json({
      success: true,
      data: resident,
    });
  }

  async check(req, res) {
    const id = req.body.id || req.body.phoneNumber;
    if (!id) {
      return res.status(400).json({ error: 'Phone number (id) is required' });
    }

    const exists = residentService.checkResidentExists(id);
    res.json({
      success: true,
      exists,
      message: exists ? 'User already registered' : 'User not found',
    });
  }

  async getAll(req, res) {
    const residents = residentService.getAllResidents();
    res.json({ success: true, data: residents });
  }

  async getById(req, res) {
    const resident = residentService.getResidentById(req.params.id);

    if (!resident) {
      return res.status(404).json({
        success: false,
        message: 'Resident not found',
      });
    }

    res.json({
      success: true,
      data: {
        _id: resident.id,
        phoneNumber: resident.phoneNumber,
        ...resident,
      },
    });
  }
}

module.exports = new ResidentController();
