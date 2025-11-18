const db = require('../client');
const { logger } = require('../../utils/logger');

class Payment {
  /**
   * Create a new payment record
   */
  static async create(paymentData) {
    const {
      userId,
      stripePaymentIntentId,
      amount,
      currency = 'EUR',
      status,
      tier,
      invoiceId,
      metadata = {},
    } = paymentData;

    const query = `
      INSERT INTO payments (
        user_id, stripe_payment_intent_id, amount, currency,
        status, tier, invoice_id, metadata
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `;

    const values = [
      userId,
      stripePaymentIntentId,
      amount,
      currency,
      status,
      tier,
      invoiceId,
      JSON.stringify(metadata),
    ];

    try {
      const result = await db.query(query, values, 'insert', 'payments');
      logger.info(`Payment created: ${stripePaymentIntentId}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Error creating payment:', error);
      throw error;
    }
  }

  /**
   * Find payment by Stripe payment intent ID
   */
  static async findByStripeId(stripePaymentIntentId) {
    const query = 'SELECT * FROM payments WHERE stripe_payment_intent_id = $1';

    try {
      const result = await db.query(query, [stripePaymentIntentId], 'select', 'payments');
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error finding payment by Stripe ID:', error);
      throw error;
    }
  }

  /**
   * Find payments by user ID
   */
  static async findByUserId(userId, page = 1, limit = 10) {
    const offset = (page - 1) * limit;

    const query = `
      SELECT * FROM payments
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT $2 OFFSET $3
    `;

    const countQuery = 'SELECT COUNT(*) FROM payments WHERE user_id = $1';

    try {
      const [result, countResult] = await Promise.all([
        db.query(query, [userId, limit, offset], 'select', 'payments'),
        db.query(countQuery, [userId], 'select', 'payments'),
      ]);

      return {
        payments: result.rows,
        total: parseInt(countResult.rows[0].count),
      };
    } catch (error) {
      logger.error('Error finding payments by user ID:', error);
      throw error;
    }
  }

  /**
   * Update payment status
   */
  static async updateStatus(stripePaymentIntentId, status, invoiceId = null) {
    const query = `
      UPDATE payments
      SET status = $1, invoice_id = $2, updated_at = NOW()
      WHERE stripe_payment_intent_id = $3
      RETURNING *
    `;

    try {
      const result = await db.query(
        query,
        [status, invoiceId, stripePaymentIntentId],
        'update',
        'payments'
      );
      logger.info(`Payment status updated: ${stripePaymentIntentId} -> ${status}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Error updating payment status:', error);
      throw error;
    }
  }

  /**
   * Get total revenue
   */
  static async getTotalRevenue(filters = {}) {
    let whereClause = 'WHERE status = \'succeeded\'';
    const values = [];
    let paramCount = 1;

    if (filters.startDate) {
      whereClause += ` AND created_at >= $${paramCount}`;
      values.push(filters.startDate);
      paramCount++;
    }

    if (filters.endDate) {
      whereClause += ` AND created_at <= $${paramCount}`;
      values.push(filters.endDate);
      paramCount++;
    }

    if (filters.tier) {
      whereClause += ` AND tier = $${paramCount}`;
      values.push(filters.tier);
      paramCount++;
    }

    const query = `
      SELECT
        currency,
        SUM(amount) as total,
        COUNT(*) as count
      FROM payments
      ${whereClause}
      GROUP BY currency
    `;

    try {
      const result = await db.query(query, values, 'select', 'payments');
      return result.rows;
    } catch (error) {
      logger.error('Error getting total revenue:', error);
      throw error;
    }
  }

  /**
   * Get successful payments count by tier
   */
  static async getPaymentsByTier() {
    const query = `
      SELECT
        tier,
        COUNT(*) as count,
        SUM(amount) as total_amount
      FROM payments
      WHERE status = 'succeeded'
      GROUP BY tier
      ORDER BY count DESC
    `;

    try {
      const result = await db.query(query, [], 'select', 'payments');
      return result.rows;
    } catch (error) {
      logger.error('Error getting payments by tier:', error);
      throw error;
    }
  }
}

module.exports = Payment;
