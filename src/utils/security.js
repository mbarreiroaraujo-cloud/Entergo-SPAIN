const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { logger } = require('./logger');
const NodeCache = require('node-cache');

// API Key cache with 5 minute TTL
const apiKeyCache = new NodeCache({ stdTTL: 300 });

/**
 * Validate API Key middleware
 */
const validateAPIKey = async (req, res, next) => {
  try {
    const apiKey = req.headers['x-api-key'] || req.query.apiKey;

    if (!apiKey) {
      return res.status(401).json({ error: 'API key required' });
    }

    // Check cache first
    const cachedKey = apiKeyCache.get(apiKey);
    if (cachedKey) {
      req.apiKeyData = cachedKey;
      return next();
    }

    // Hash the API key
    const keyHash = hashAPIKey(apiKey);

    // Validate against database (mock implementation)
    const keyData = await validateKeyInDatabase(keyHash);

    if (!keyData || !keyData.is_active) {
      return res.status(401).json({ error: 'Invalid or inactive API key' });
    }

    // Check expiration
    if (keyData.expires_at && new Date(keyData.expires_at) < new Date()) {
      return res.status(401).json({ error: 'API key expired' });
    }

    // Cache the validated key
    apiKeyCache.set(apiKey, keyData);

    req.apiKeyData = keyData;
    next();
  } catch (error) {
    logger.error('API key validation error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

/**
 * Hash API key for secure storage
 */
const hashAPIKey = (apiKey) => {
  const salt = process.env.API_KEY_SALT || 'default-salt';
  return crypto
    .createHmac('sha256', salt)
    .update(apiKey)
    .digest('hex');
};

/**
 * Validate API key in database (mock)
 */
const validateKeyInDatabase = async (keyHash) => {
  // TODO: Replace with actual database query
  return {
    id: 'key-123',
    is_active: true,
    permissions: ['read', 'write'],
    rate_limit: 100,
    expires_at: null,
  };
};

/**
 * Rate limiter middleware
 */
const rateLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: async (req) => {
    // Premium users get higher limits
    if (req.apiKeyData && req.apiKeyData.rate_limit) {
      return req.apiKeyData.rate_limit;
    }
    return parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100;
  },
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logger.warn(`Rate limit exceeded for IP: ${req.ip}`);
    res.status(429).json({
      error: 'Too many requests',
      retryAfter: Math.ceil(req.rateLimit.resetTime / 1000),
    });
  },
});

/**
 * Sanitize user input to prevent XSS and injection attacks
 */
const sanitizeInput = (input) => {
  if (typeof input !== 'string') return input;

  // Remove dangerous patterns
  let sanitized = input
    .replace(/<script[^>]*>.*?<\/script>/gi, '')
    .replace(/<iframe[^>]*>.*?<\/iframe>/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '')
    .replace(/[<>]/g, '')
    .trim();

  // Check for SQL injection patterns
  const sqlPatterns = [
    /(\b(SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|EXEC|EXECUTE)\b)/gi,
    /(--|\;|\/\*|\*\/)/g,
    /('\s*(OR|AND)\s*'?\d+'?\s*=\s*'?\d+)/gi,
  ];

  sqlPatterns.forEach((pattern) => {
    if (pattern.test(sanitized)) {
      logger.warn('Potential SQL injection attempt detected:', input);
      sanitized = '';
    }
  });

  // Check for command injection
  const cmdPatterns = [
    /[`|&;$()<>]/g,
    /(rm\s+-rf|\.\.\/|\.\.\\)/g,
  ];

  cmdPatterns.forEach((pattern) => {
    if (pattern.test(sanitized)) {
      logger.warn('Potential command injection attempt detected:', input);
      sanitized = '';
    }
  });

  return sanitized;
};

/**
 * Sanitize object recursively
 */
const sanitizeObject = (obj) => {
  if (typeof obj !== 'object' || obj === null) {
    return sanitizeInput(obj);
  }

  if (Array.isArray(obj)) {
    return obj.map(sanitizeObject);
  }

  const sanitized = {};
  Object.keys(obj).forEach((key) => {
    sanitized[key] = sanitizeObject(obj[key]);
  });

  return sanitized;
};

/**
 * Input sanitization middleware
 */
const sanitizeMiddleware = (req, res, next) => {
  if (req.body) {
    req.body = sanitizeObject(req.body);
  }

  if (req.query) {
    req.query = sanitizeObject(req.query);
  }

  if (req.params) {
    req.params = sanitizeObject(req.params);
  }

  next();
};

/**
 * Generate secure API key
 */
const generateAPIKey = () => {
  return crypto.randomBytes(32).toString('hex');
};

/**
 * Encrypt sensitive data
 */
const encrypt = (text) => {
  const algorithm = 'aes-256-cbc';
  const key = Buffer.from(process.env.ENCRYPTION_KEY || 'default-key-32-characters-long!', 'utf-8');
  const iv = crypto.randomBytes(16);

  const cipher = crypto.createCipheriv(algorithm, key, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  return `${iv.toString('hex')}:${encrypted}`;
};

/**
 * Decrypt sensitive data
 */
const decrypt = (text) => {
  const algorithm = 'aes-256-cbc';
  const key = Buffer.from(process.env.ENCRYPTION_KEY || 'default-key-32-characters-long!', 'utf-8');

  const parts = text.split(':');
  const iv = Buffer.from(parts.shift(), 'hex');
  const encrypted = parts.join(':');

  const decipher = crypto.createDecipheriv(algorithm, key, iv);
  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
};

module.exports = {
  validateAPIKey,
  rateLimiter,
  sanitizeInput,
  sanitizeObject,
  sanitizeMiddleware,
  hashAPIKey,
  generateAPIKey,
  encrypt,
  decrypt,
};
