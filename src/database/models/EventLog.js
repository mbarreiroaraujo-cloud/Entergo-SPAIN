const db = require('../client');
const { logger } = require('../../utils/logger');

/**
 * Event Log for idempotency tracking
 */
class EventLog {
  /**
   * Create event log entry
   */
  static async create(eventId, eventType, payload) {
    const query = `
      INSERT INTO event_log (event_id, event_type, payload, status)
      VALUES ($1, $2, $3, 'processing')
      RETURNING *
    `;

    try {
      const result = await db.query(
        query,
        [eventId, eventType, JSON.stringify(payload)],
        'insert',
        'event_log'
      );
      return result.rows[0];
    } catch (error) {
      // If duplicate event_id, it means already processed
      if (error.code === '23505') {
        return null;
      }
      logger.error('Error creating event log:', error);
      throw error;
    }
  }

  /**
   * Check if event has been processed
   */
  static async isProcessed(eventId) {
    const query = 'SELECT * FROM event_log WHERE event_id = $1';

    try {
      const result = await db.query(query, [eventId], 'select', 'event_log');
      return result.rows.length > 0;
    } catch (error) {
      logger.error('Error checking event:', error);
      return false;
    }
  }

  /**
   * Update event result
   */
  static async updateResult(eventId, result, status = 'completed') {
    const query = `
      UPDATE event_log
      SET result = $1, status = $2, processed_at = NOW()
      WHERE event_id = $3
      RETURNING *
    `;

    try {
      const queryResult = await db.query(
        query,
        [JSON.stringify(result), status, eventId],
        'update',
        'event_log'
      );
      return queryResult.rows[0];
    } catch (error) {
      logger.error('Error updating event result:', error);
      throw error;
    }
  }

  /**
   * Get event by ID
   */
  static async findById(eventId) {
    const query = 'SELECT * FROM event_log WHERE event_id = $1';

    try {
      const result = await db.query(query, [eventId], 'select', 'event_log');
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error finding event:', error);
      throw error;
    }
  }

  /**
   * Get events by type
   */
  static async findByType(eventType, limit = 100) {
    const query = `
      SELECT * FROM event_log
      WHERE event_type = $1
      ORDER BY created_at DESC
      LIMIT $2
    `;

    try {
      const result = await db.query(query, [eventType, limit], 'select', 'event_log');
      return result.rows;
    } catch (error) {
      logger.error('Error finding events by type:', error);
      throw error;
    }
  }

  /**
   * Clean old events (retention policy)
   */
  static async cleanOldEvents(daysToKeep = 30) {
    const query = `
      DELETE FROM event_log
      WHERE created_at < NOW() - INTERVAL '${daysToKeep} days'
      AND status = 'completed'
    `;

    try {
      const result = await db.query(query, [], 'delete', 'event_log');
      logger.info(`Cleaned ${result.rowCount} old events`);
      return result.rowCount;
    } catch (error) {
      logger.error('Error cleaning old events:', error);
      throw error;
    }
  }
}

module.exports = EventLog;
