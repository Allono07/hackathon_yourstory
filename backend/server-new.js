// Load environment variables
require('dotenv').config();
require('./src/utils/insecureSsl').applyInsecureSslIfNeeded();

const express = require('express');
const cors = require('cors');
const http = require('http');
const path = require('path');

const { PORT, CORS_ORIGIN } = require('./src/config/constants');

const applicationLogStore = require('./src/services/applicationLogStore');
const websocketManager = require('./src/utils/websocketManager');
const { registerRoutes } = require('./src/routes');
const { errorHandler, notFoundHandler } = require('./src/middleware/errorHandler');
const driverController = require('./src/controllers/driverController');

applicationLogStore.installConsoleCapture();

/**
 * Application Bootstrap (Supabase mode)
 */
class Application {
  constructor() {
    this.app = express();
    this.server = http.createServer(this.app);
  }

  configureMiddleware() {
    this.app.use(cors({ origin: CORS_ORIGIN }));
    this.app.use(express.json({ limit: '6mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '6mb' }));
    this.app.use((req, res, next) => {
      if (!req.path.startsWith('/api') && req.path !== '/health') {
        return next();
      }

      const startedAt = Date.now();
      res.on('finish', () => {
        const parts = [
          `[HTTP] ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - startedAt}ms`,
        ];
        if (req.body?.driverId) parts.push(`driverId=${req.body.driverId}`);
        if (req.params?.id) parts.push(`id=${req.params.id}`);
        console.info(parts.join(' '));
      });
      next();
    });
    this.app.use(express.static(path.join(__dirname, 'public')));
  }

  setupWebSocket() {
    const io = websocketManager.initialize(this.server);
    driverController.setSocketIO(io);
  }

  setupRoutes() {
    registerRoutes(this.app);
    this.app.use(notFoundHandler);
    this.app.use(errorHandler);
  }

  async start() {
    try {
      await require('./src/services/settingsStore').initialize();
      this.configureMiddleware();
      this.setupWebSocket();
      this.setupRoutes();

      this.server.listen(PORT, () => {
        console.log(`🚀 Server running on port ${PORT}`);
        console.log(`📡 Mode: Supabase`);
        console.log(`📍 Proximity threshold configured`);
      });
    } catch (error) {
      console.error('Failed to start application:', error);
      process.exit(1);
    }
  }

  async shutdown() {
    console.log('Shutting down gracefully...');
    websocketManager.stopInactivityChecker();
    this.server.close(() => {
      console.log('Server closed');
      process.exit(0);
    });
  }
}

const app = new Application();
app.start();

process.on('SIGTERM', () => app.shutdown());
process.on('SIGINT', () => app.shutdown());

module.exports = app;
