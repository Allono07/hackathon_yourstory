const userStore = require('./userStore');

/**
 * Resident Service — in-memory only (no database).
 */
class ResidentService {
  login(phoneNumber, password) {
    return userStore.authenticate(phoneNumber, password);
  }

  getResidentById(id) {
    return userStore.getResidentById(id);
  }

  getAllResidents() {
    return userStore.getAllResidents();
  }

  checkResidentExists(id) {
    return userStore.getResidentById(id) !== null;
  }
}

module.exports = new ResidentService();
