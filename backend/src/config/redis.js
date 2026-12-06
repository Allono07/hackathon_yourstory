const Redis = require('ioredis');

// Redis connection configuration
const redisConfig = {
  host: process.env.REDIS_HOST || 'localhost',
  port: process.env.REDIS_PORT || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  retryStrategy: (times) => {
    const delay = Math.min(times * 50, 2000);
    return delay;
  }
};

// Create Redis instances
// 1. General purpose client (caching, simple keys)
const redisClient = new Redis(redisConfig);

// 2. Publisher client (for Pub/Sub)
const redisPub = new Redis(redisConfig);

// 3. Subscriber client (for Pub/Sub)
const redisSub = new Redis(redisConfig);

redisClient.on('connect', () => console.log('Redis Client Connected'));
redisClient.on('error', (err) => console.error('Redis Client Error', err));

module.exports = {
  redisClient,
  redisPub,
  redisSub,
  redisConfig
};
