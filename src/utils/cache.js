const Redis = require('ioredis');
const NodeCache = require('node-cache');
const { logger } = require('./logger');
const metrics = require('./metrics');

/**
 * Redis cache client
 */
class RedisCache {
  constructor() {
    this.client = null;
    this.isConnected = false;
    this.connect();
  }

  /**
   * Connect to Redis
   */
  connect() {
    try {
      const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

      this.client = new Redis(redisUrl, {
        retryStrategy(times) {
          const delay = Math.min(times * 50, 2000);
          return delay;
        },
        maxRetriesPerRequest: 3,
      });

      this.client.on('connect', () => {
        this.isConnected = true;
        logger.info('Redis connected');
      });

      this.client.on('error', (error) => {
        this.isConnected = false;
        logger.error('Redis error:', error);
        metrics.trackError('redis', 'critical');
      });

      this.client.on('close', () => {
        this.isConnected = false;
        logger.warn('Redis connection closed');
      });
    } catch (error) {
      logger.error('Failed to initialize Redis:', error);
      this.isConnected = false;
    }
  }

  /**
   * Get value from cache
   */
  async get(key) {
    try {
      if (!this.isConnected) {
        throw new Error('Redis not connected');
      }

      const value = await this.client.get(key);

      if (value) {
        metrics.trackCacheHit('redis');
        return JSON.parse(value);
      }

      metrics.trackCacheMiss('redis');
      return null;
    } catch (error) {
      logger.error(`Redis get error for key ${key}:`, error);
      metrics.trackCacheMiss('redis');
      return null;
    }
  }

  /**
   * Set value in cache
   */
  async set(key, value, ttl = 300) {
    try {
      if (!this.isConnected) {
        throw new Error('Redis not connected');
      }

      const serialized = JSON.stringify(value);

      if (ttl) {
        await this.client.setex(key, ttl, serialized);
      } else {
        await this.client.set(key, serialized);
      }

      return true;
    } catch (error) {
      logger.error(`Redis set error for key ${key}:`, error);
      return false;
    }
  }

  /**
   * Delete value from cache
   */
  async del(key) {
    try {
      if (!this.isConnected) {
        throw new Error('Redis not connected');
      }

      await this.client.del(key);
      return true;
    } catch (error) {
      logger.error(`Redis del error for key ${key}:`, error);
      return false;
    }
  }

  /**
   * Check if key exists
   */
  async exists(key) {
    try {
      if (!this.isConnected) {
        return false;
      }

      const result = await this.client.exists(key);
      return result === 1;
    } catch (error) {
      logger.error(`Redis exists error for key ${key}:`, error);
      return false;
    }
  }

  /**
   * Increment value
   */
  async incr(key) {
    try {
      if (!this.isConnected) {
        throw new Error('Redis not connected');
      }

      return await this.client.incr(key);
    } catch (error) {
      logger.error(`Redis incr error for key ${key}:`, error);
      return null;
    }
  }

  /**
   * Set expiration
   */
  async expire(key, seconds) {
    try {
      if (!this.isConnected) {
        throw new Error('Redis not connected');
      }

      await this.client.expire(key, seconds);
      return true;
    } catch (error) {
      logger.error(`Redis expire error for key ${key}:`, error);
      return false;
    }
  }

  /**
   * Get all keys matching pattern
   */
  async keys(pattern) {
    try {
      if (!this.isConnected) {
        return [];
      }

      return await this.client.keys(pattern);
    } catch (error) {
      logger.error(`Redis keys error for pattern ${pattern}:`, error);
      return [];
    }
  }

  /**
   * Flush all keys
   */
  async flush() {
    try {
      if (!this.isConnected) {
        throw new Error('Redis not connected');
      }

      await this.client.flushall();
      logger.info('Redis cache flushed');
      return true;
    } catch (error) {
      logger.error('Redis flush error:', error);
      return false;
    }
  }

  /**
   * Close connection
   */
  async close() {
    if (this.client) {
      await this.client.quit();
      logger.info('Redis connection closed');
    }
  }
}

/**
 * In-memory cache fallback
 */
class MemoryCache {
  constructor(options = {}) {
    this.cache = new NodeCache({
      stdTTL: options.ttl || 300,
      checkperiod: options.checkperiod || 60,
      useClones: false,
    });

    logger.info('Memory cache initialized');
  }

  /**
   * Get value from cache
   */
  async get(key) {
    const value = this.cache.get(key);

    if (value !== undefined) {
      metrics.trackCacheHit('memory');
      return value;
    }

    metrics.trackCacheMiss('memory');
    return null;
  }

  /**
   * Set value in cache
   */
  async set(key, value, ttl) {
    const success = this.cache.set(key, value, ttl);
    return success;
  }

  /**
   * Delete value from cache
   */
  async del(key) {
    return this.cache.del(key) > 0;
  }

  /**
   * Check if key exists
   */
  async exists(key) {
    return this.cache.has(key);
  }

  /**
   * Flush all keys
   */
  async flush() {
    this.cache.flushAll();
    return true;
  }

  /**
   * Get stats
   */
  getStats() {
    return this.cache.getStats();
  }
}

/**
 * Cache manager with fallback
 */
class CacheManager {
  constructor() {
    this.redis = new RedisCache();
    this.memory = new MemoryCache();
  }

  /**
   * Get value from cache (try Redis, fallback to memory)
   */
  async get(key) {
    // Try Redis first
    let value = await this.redis.get(key);

    if (value !== null) {
      return value;
    }

    // Fallback to memory cache
    value = await this.memory.get(key);

    return value;
  }

  /**
   * Set value in cache (both Redis and memory)
   */
  async set(key, value, ttl = 300) {
    // Set in both caches
    const redisResult = await this.redis.set(key, value, ttl);
    const memoryResult = await this.memory.set(key, value, ttl);

    return redisResult || memoryResult;
  }

  /**
   * Delete value from cache (both Redis and memory)
   */
  async del(key) {
    await this.redis.del(key);
    await this.memory.del(key);
    return true;
  }

  /**
   * Flush all caches
   */
  async flush() {
    await this.redis.flush();
    await this.memory.flush();
    return true;
  }

  /**
   * Close connections
   */
  async close() {
    await this.redis.close();
  }
}

// Export singleton instance
module.exports = new CacheManager();
