const locationWorker = require('./locationWorker');
const userWorker = require('./userWorker');
const notificationWorker = require('./notificationWorker');

async function startWorkers() {
  try {
    console.log('Initializing workers...');
    
    // Start workers in parallel
    await Promise.all([
      locationWorker.start(),
      userWorker.start(),
      notificationWorker.start()
    ]);
    
    console.log('All workers started successfully');
  } catch (error) {
    console.error('Error starting workers:', error);
  }
}

module.exports = { startWorkers };
