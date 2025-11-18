const { Pool } = require('pg');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');

/**
 * PostgreSQL Database Client
 */
class DatabaseClient {
  constructor() {
    this.pool = null;
    this.isConnected = false;
    this.connect();
  }

  /**
   * Connect to PostgreSQL
   */
  connect() {
    try {
      this.pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        min: parseInt(process.env.DB_POOL_MIN) || 2,
        max: parseInt(process.env.DB_POOL_MAX) || 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });

      this.pool.on('connect', () => {
        this.isConnected = true;
        logger.info('PostgreSQL connected');
      });

      this.pool.on('error', (error) => {
        this.isConnected = false;
        logger.error('PostgreSQL error:', error);
        metrics.trackError('database', 'critical');
      });

      // Test connection
      this.testConnection();
    } catch (error) {
      logger.error('Failed to initialize PostgreSQL:', error);
      this.isConnected = false;
    }
  }

  /**
   * Test database connection
   */
  async testConnection() {
    try {
      const client = await this.pool.connect();
      await client.query('SELECT NOW()');
      client.release();
      logger.info('Database connection test successful');
    } catch (error) {
      logger.error('Database connection test failed:', error);
      throw error;
    }
  }

  /**
   * Execute query with metrics tracking
   */
  async query(text, params = [], queryType = 'select', table = 'unknown') {
    const start = Date.now();

    try {
      const result = await this.pool.query(text, params);
      const duration = (Date.now() - start) / 1000;

      metrics.trackDBQuery(queryType, table, duration);

      return result;
    } catch (error) {
      logger.error('Database query error:', { text, error: error.message });
      metrics.trackError('database_query', 'warning');
      throw error;
    }
  }

  /**
   * Execute transaction
   */
  async transaction(callback) {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error('Transaction error:', error);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Close all connections
   */
  async close() {
    if (this.pool) {
      await this.pool.end();
      logger.info('Database connections closed');
    }
  }

  /**
   * Get pool stats
   */
  getStats() {
    return {
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
    };
  }
}

// Export singleton instance
module.exports = new DatabaseClient();
