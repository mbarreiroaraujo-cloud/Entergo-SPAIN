const crypto = require('crypto');
const moment = require('moment-timezone');
const { v4: uuidv4 } = require('uuid');

/**
 * Generate unique ID
 */
const generateId = () => {
  return uuidv4();
};

/**
 * Generate correlation ID for request tracking
 */
const generateCorrelationId = () => {
  return `req_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
};

/**
 * Sleep utility
 */
const sleep = (ms) => {
  return new Promise((resolve) => setTimeout(resolve, ms));
};

/**
 * Retry function with exponential backoff
 */
const retryWithBackoff = async (fn, maxRetries = 3, initialDelay = 1000) => {
  let lastError;
  let delay = initialDelay;

  for (let i = 0; i <= maxRetries; i++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (i === maxRetries) {
        throw error;
      }

      await sleep(delay);
      delay *= 2; // Exponential backoff
    }
  }

  throw lastError;
};

/**
 * Parse pagination parameters
 */
const parsePagination = (req) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const offset = (page - 1) * limit;

  return { page, limit, offset };
};

/**
 * Format pagination response
 */
const formatPaginationResponse = (data, total, page, limit) => {
  const totalPages = Math.ceil(total / limit);

  return {
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
  };
};

/**
 * Convert to timezone
 */
const toTimezone = (date, timezone = 'Europe/Madrid') => {
  return moment(date).tz(timezone);
};

/**
 * Format date for Spain
 */
const formatDateES = (date) => {
  return moment(date).tz('Europe/Madrid').format('DD/MM/YYYY HH:mm');
};

/**
 * Check if time is in quiet hours (22:00 - 08:00)
 */
const isQuietHours = (timezone = 'Europe/Madrid') => {
  const hour = moment().tz(timezone).hour();
  return hour >= 22 || hour < 8;
};

/**
 * Get optimal send time (avoid quiet hours)
 */
const getOptimalSendTime = (timezone = 'Europe/Madrid') => {
  const now = moment().tz(timezone);
  const hour = now.hour();

  // If in quiet hours, schedule for 9 AM next day
  if (hour >= 22 || hour < 8) {
    return now.clone().add(1, 'day').hour(9).minute(0).second(0);
  }

  // If late evening (20-22), schedule for next morning
  if (hour >= 20) {
    return now.clone().add(1, 'day').hour(9).minute(0).second(0);
  }

  // Otherwise, send now
  return now;
};

/**
 * Validate email
 */
const isValidEmail = (email) => {
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(email);
};

/**
 * Validate phone number (international format)
 */
const isValidPhone = (phone) => {
  const re = /^\+[1-9]\d{1,14}$/;
  return re.test(phone);
};

/**
 * Mask sensitive data
 */
const maskEmail = (email) => {
  const [name, domain] = email.split('@');
  const maskedName = name.charAt(0) + '*'.repeat(name.length - 2) + name.charAt(name.length - 1);
  return `${maskedName}@${domain}`;
};

const maskPhone = (phone) => {
  return phone.slice(0, -4).replace(/\d/g, '*') + phone.slice(-4);
};

/**
 * Calculate percentage
 */
const calculatePercentage = (completed, total) => {
  if (total === 0) return 0;
  return Math.round((completed / total) * 100);
};

/**
 * Deep clone object
 */
const deepClone = (obj) => {
  return JSON.parse(JSON.stringify(obj));
};

/**
 * Remove undefined/null values from object
 */
const cleanObject = (obj) => {
  return Object.fromEntries(
    Object.entries(obj).filter(([_, v]) => v !== null && v !== undefined)
  );
};

/**
 * Group array by key
 */
const groupBy = (array, key) => {
  return array.reduce((result, item) => {
    const group = item[key];
    if (!result[group]) {
      result[group] = [];
    }
    result[group].push(item);
    return result;
  }, {});
};

/**
 * Chunk array
 */
const chunk = (array, size) => {
  const chunks = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
};

/**
 * Truncate string
 */
const truncate = (str, length = 100) => {
  if (str.length <= length) return str;
  return str.substring(0, length) + '...';
};

/**
 * Format currency
 */
const formatCurrency = (amount, currency = 'EUR') => {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency,
  }).format(amount / 100); // Amount in cents
};

/**
 * Calculate churn score based on activity
 */
const calculateChurnScore = (lastActivity, signupDate, expectedActivityDays = 7) => {
  const daysSinceActivity = moment().diff(moment(lastActivity), 'days');
  const daysSinceSignup = moment().diff(moment(signupDate), 'days');

  // New users (< 7 days) - different scoring
  if (daysSinceSignup < 7) {
    return daysSinceActivity > 3 ? 0.7 : 0.2;
  }

  // Regular scoring
  if (daysSinceActivity > expectedActivityDays * 2) {
    return 0.9; // High churn risk
  } else if (daysSinceActivity > expectedActivityDays) {
    return 0.6; // Medium churn risk
  } else {
    return 0.2; // Low churn risk
  }
};

/**
 * Get region from nationality code
 */
const getRegion = (nationality) => {
  const regions = {
    US: 'US',
    CA: 'US',
    GB: 'UK',
    IE: 'UK',
    FR: 'EU',
    DE: 'EU',
    IT: 'EU',
    ES: 'EU',
    PT: 'EU',
    NL: 'EU',
    BE: 'EU',
    AR: 'LATAM',
    BR: 'LATAM',
    MX: 'LATAM',
    CO: 'LATAM',
    CL: 'LATAM',
    PE: 'LATAM',
    VE: 'LATAM',
  };

  return regions[nationality] || 'OTHER';
};

/**
 * Detect language from text (simple implementation)
 */
const detectLanguage = (text) => {
  const spanishWords = ['el', 'la', 'de', 'que', 'y', 'a', 'en', 'los', 'del', 'se', 'las'];
  const englishWords = ['the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i'];
  const frenchWords = ['le', 'de', 'un', 'être', 'et', 'à', 'il', 'avoir', 'ne', 'je'];

  const words = text.toLowerCase().split(/\s+/);

  const spanishScore = words.filter((w) => spanishWords.includes(w)).length;
  const englishScore = words.filter((w) => englishWords.includes(w)).length;
  const frenchScore = words.filter((w) => frenchWords.includes(w)).length;

  const max = Math.max(spanishScore, englishScore, frenchScore);

  if (max === spanishScore) return 'es';
  if (max === englishScore) return 'en';
  if (max === frenchScore) return 'fr';

  return 'es'; // Default to Spanish
};

module.exports = {
  generateId,
  generateCorrelationId,
  sleep,
  retryWithBackoff,
  parsePagination,
  formatPaginationResponse,
  toTimezone,
  formatDateES,
  isQuietHours,
  getOptimalSendTime,
  isValidEmail,
  isValidPhone,
  maskEmail,
  maskPhone,
  calculatePercentage,
  deepClone,
  cleanObject,
  groupBy,
  chunk,
  truncate,
  formatCurrency,
  calculateChurnScore,
  getRegion,
  detectLanguage,
};
