const util = require('util');

const RETENTION_MS = 2 * 24 * 60 * 60 * 1000;
const MAX_LOGS = parseInt(process.env.APP_LOG_MAX_ENTRIES || '5000', 10);
const LEVELS = new Set(['log', 'info', 'warn', 'error', 'debug']);

class ApplicationLogStore {
  constructor() {
    this.logs = [];
    this.originalConsole = null;
    this.nextId = 1;
  }

  installConsoleCapture() {
    if (this.originalConsole) return;

    this.originalConsole = {
      log: console.log.bind(console),
      info: console.info.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
      debug: console.debug.bind(console),
    };

    ['log', 'info', 'warn', 'error', 'debug'].forEach((level) => {
      console[level] = (...args) => {
        this.add(level, args);
        this.originalConsole[level](...args);
      };
    });
  }

  add(level, args, meta = {}) {
    const normalizedLevel = LEVELS.has(level) ? level : 'log';
    const now = new Date();

    this.logs.push({
      id: this.nextId,
      timestamp: now.toISOString(),
      level: normalizedLevel,
      message: util.format(...args),
      meta,
    });
    this.nextId += 1;

    this.prune(now.getTime());
  }

  getLogs({ level, search, limit = 300 } = {}) {
    this.prune(Date.now());

    const normalizedLevel = LEVELS.has(level) ? level : '';
    const normalizedSearch = String(search || '').trim().toLowerCase();
    const boundedLimit = Math.min(Math.max(parseInt(limit, 10) || 300, 1), 1000);

    let filtered = this.logs;

    if (normalizedLevel) {
      filtered = filtered.filter((entry) => entry.level === normalizedLevel);
    }

    if (normalizedSearch) {
      filtered = filtered.filter((entry) => {
        const haystack = `${entry.timestamp} ${entry.level} ${entry.message} ${JSON.stringify(entry.meta || {})}`.toLowerCase();
        return haystack.includes(normalizedSearch);
      });
    }

    return filtered.slice(-boundedLimit).reverse();
  }

  prune(nowMs = Date.now()) {
    const cutoff = nowMs - RETENTION_MS;
    while (this.logs.length && new Date(this.logs[0].timestamp).getTime() < cutoff) {
      this.logs.shift();
    }
    if (this.logs.length > MAX_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_LOGS);
    }
  }

  getStats() {
    this.prune(Date.now());
    return {
      count: this.logs.length,
      retentionHours: 48,
      maxEntries: MAX_LOGS,
      oldestTimestamp: this.logs[0]?.timestamp || null,
      newestTimestamp: this.logs[this.logs.length - 1]?.timestamp || null,
    };
  }
}

module.exports = new ApplicationLogStore();
