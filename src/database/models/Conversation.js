const db = require('../client');
const { logger } = require('../../utils/logger');

class Conversation {
  /**
   * Create a new conversation
   */
  static async create(conversationData) {
    const {
      userId,
      channel,
      language = 'es',
      context = {},
    } = conversationData;

    const query = `
      INSERT INTO conversations (user_id, channel, language, context)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `;

    const values = [userId, channel, language, JSON.stringify(context)];

    try {
      const result = await db.query(query, values, 'insert', 'conversations');
      logger.info(`Conversation created for user: ${userId}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Error creating conversation:', error);
      throw error;
    }
  }

  /**
   * Find conversation by ID
   */
  static async findById(id) {
    const query = 'SELECT * FROM conversations WHERE id = $1';

    try {
      const result = await db.query(query, [id], 'select', 'conversations');
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error finding conversation:', error);
      throw error;
    }
  }

  /**
   * Find active conversation for user
   */
  static async findActiveByUser(userId, channel) {
    const query = `
      SELECT * FROM conversations
      WHERE user_id = $1 AND channel = $2 AND escalated = false
      ORDER BY updated_at DESC
      LIMIT 1
    `;

    try {
      const result = await db.query(query, [userId, channel], 'select', 'conversations');
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error finding active conversation:', error);
      throw error;
    }
  }

  /**
   * Update conversation context
   */
  static async updateContext(id, context) {
    const query = `
      UPDATE conversations
      SET context = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING *
    `;

    try {
      const result = await db.query(
        query,
        [JSON.stringify(context), id],
        'update',
        'conversations'
      );
      return result.rows[0];
    } catch (error) {
      logger.error('Error updating conversation context:', error);
      throw error;
    }
  }

  /**
   * Update sentiment score
   */
  static async updateSentiment(id, sentimentScore) {
    const query = `
      UPDATE conversations
      SET sentiment_score = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING *
    `;

    try {
      const result = await db.query(query, [sentimentScore, id], 'update', 'conversations');
      return result.rows[0];
    } catch (error) {
      logger.error('Error updating conversation sentiment:', error);
      throw error;
    }
  }

  /**
   * Increment failed attempts
   */
  static async incrementFailedAttempts(id) {
    const query = `
      UPDATE conversations
      SET failed_attempts = failed_attempts + 1, updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;

    try {
      const result = await db.query(query, [id], 'update', 'conversations');
      return result.rows[0];
    } catch (error) {
      logger.error('Error incrementing failed attempts:', error);
      throw error;
    }
  }

  /**
   * Escalate conversation to human
   */
  static async escalate(id) {
    const query = `
      UPDATE conversations
      SET escalated = true, updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `;

    try {
      const result = await db.query(query, [id], 'update', 'conversations');
      logger.info(`Conversation escalated: ${id}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Error escalating conversation:', error);
      throw error;
    }
  }

  /**
   * Add message to conversation
   */
  static async addMessage(conversationId, role, content, intent = null, sentiment = null) {
    const query = `
      INSERT INTO messages (conversation_id, role, content, intent, sentiment)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `;

    try {
      const result = await db.query(
        query,
        [conversationId, role, content, intent, sentiment],
        'insert',
        'messages'
      );
      return result.rows[0];
    } catch (error) {
      logger.error('Error adding message:', error);
      throw error;
    }
  }

  /**
   * Get conversation messages
   */
  static async getMessages(conversationId, limit = 50) {
    const query = `
      SELECT * FROM messages
      WHERE conversation_id = $1
      ORDER BY created_at ASC
      LIMIT $2
    `;

    try {
      const result = await db.query(query, [conversationId, limit], 'select', 'messages');
      return result.rows;
    } catch (error) {
      logger.error('Error getting messages:', error);
      throw error;
    }
  }

  /**
   * Get conversation history for user
   */
  static async getHistory(userId, page = 1, limit = 10) {
    const offset = (page - 1) * limit;

    const query = `
      SELECT * FROM conversations
      WHERE user_id = $1
      ORDER BY updated_at DESC
      LIMIT $2 OFFSET $3
    `;

    try {
      const result = await db.query(query, [userId, limit, offset], 'select', 'conversations');
      return result.rows;
    } catch (error) {
      logger.error('Error getting conversation history:', error);
      throw error;
    }
  }
}

module.exports = Conversation;
