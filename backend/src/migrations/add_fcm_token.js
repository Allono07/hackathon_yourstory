const database = require('../config/database');

async function addFCMTokenColumn() {
  try {
    await database.query(`
      ALTER TABLE residents 
      ADD COLUMN IF NOT EXISTS fcm_token TEXT;
    `);
    console.log('Successfully added fcm_token column to residents table');
  } catch (error) {
    console.error('Error adding fcm_token column:', error);
  } finally {
    await database.end();
  }
}

addFCMTokenColumn();