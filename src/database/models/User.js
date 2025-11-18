const db = require('../client');
const bcrypt = require('bcrypt');
const { generateId } = require('../../utils/helpers');
const { logger } = require('../../utils/logger');

class User {
  /**
   * Create a new user
   */
  static async create(userData) {
    const {
      email,
      password,
      nationality,
      documentType,
      phone,
      city,
      arrivalDate,
      tier = 'free',
      language = 'es',
    } = userData;

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    const query = `
      INSERT INTO users (
        email, password_hash, nationality, document_type, phone,
        city, arrival_date, tier, language
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `;

    const values = [
      email,
      passwordHash,
      nationality,
      documentType,
      phone,
      city,
      arrivalDate,
      tier,
      language,
    ];

    try {
      const result = await db.query(query, values, 'insert', 'users');
      logger.info(`User created: ${email}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Error creating user:', error);
      throw error;
    }
  }

  /**
   * Find user by ID
   */
  static async findById(id) {
    const query = 'SELECT * FROM users WHERE id = $1';

    try {
      const result = await db.query(query, [id], 'select', 'users');
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error finding user by ID:', error);
      throw error;
    }
  }

  /**
   * Find user by email
   */
  static async findByEmail(email) {
    const query = 'SELECT * FROM users WHERE email = $1';

    try {
      const result = await db.query(query, [email], 'select', 'users');
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error finding user by email:', error);
      throw error;
    }
  }

  /**
   * Update user
   */
  static async update(id, updates) {
    const allowedFields = [
      'phone',
      'city',
      'arrival_date',
      'tier',
      'language',
      'timezone',
      'email_verified',
      'metadata',
    ];

    const fields = Object.keys(updates).filter((key) => allowedFields.includes(key));

    if (fields.length === 0) {
      throw new Error('No valid fields to update');
    }

    const setClause = fields.map((field, index) => `${field} = $${index + 2}`).join(', ');
    const values = [id, ...fields.map((field) => updates[field])];

    const query = `
      UPDATE users
      SET ${setClause}
      WHERE id = $1
      RETURNING *
    `;

    try {
      const result = await db.query(query, values, 'update', 'users');
      logger.info(`User updated: ${id}`);
      return result.rows[0];
    } catch (error) {
      logger.error('Error updating user:', error);
      throw error;
    }
  }

  /**
   * Verify password
   */
  static async verifyPassword(user, password) {
    return await bcrypt.compare(password, user.password_hash);
  }

  /**
   * Update last login
   */
  static async updateLastLogin(id) {
    const query = 'UPDATE users SET last_login = NOW() WHERE id = $1';

    try {
      await db.query(query, [id], 'update', 'users');
    } catch (error) {
      logger.error('Error updating last login:', error);
    }
  }

  /**
   * Get all users with pagination
   */
  static async findAll(page = 1, limit = 10, filters = {}) {
    const offset = (page - 1) * limit;
    let whereClause = 'WHERE 1=1';
    const values = [];
    let paramCount = 1;

    if (filters.tier) {
      whereClause += ` AND tier = $${paramCount}`;
      values.push(filters.tier);
      paramCount++;
    }

    if (filters.nationality) {
      whereClause += ` AND nationality = $${paramCount}`;
      values.push(filters.nationality);
      paramCount++;
    }

    if (filters.isActive !== undefined) {
      whereClause += ` AND is_active = $${paramCount}`;
      values.push(filters.isActive);
      paramCount++;
    }

    const query = `
      SELECT * FROM users
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT $${paramCount} OFFSET $${paramCount + 1}
    `;

    values.push(limit, offset);

    const countQuery = `SELECT COUNT(*) FROM users ${whereClause}`;

    try {
      const [result, countResult] = await Promise.all([
        db.query(query, values, 'select', 'users'),
        db.query(countQuery, values.slice(0, -2), 'select', 'users'),
      ]);

      return {
        users: result.rows,
        total: parseInt(countResult.rows[0].count),
      };
    } catch (error) {
      logger.error('Error finding users:', error);
      throw error;
    }
  }

  /**
   * Delete user (soft delete)
   */
  static async delete(id) {
    const query = 'UPDATE users SET is_active = false WHERE id = $1';

    try {
      await db.query(query, [id], 'update', 'users');
      logger.info(`User deleted: ${id}`);
    } catch (error) {
      logger.error('Error deleting user:', error);
      throw error;
    }
  }
}

module.exports = User;
