const { logger } = require('./logger');
const metrics = require('./metrics');

/**
 * Circuit Breaker Pattern Implementation
 * Prevents cascading failures by failing fast when a service is unhealthy
 */
class CircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold || 5;
    this.timeout = options.timeout || 30000; // 30 seconds
    this.resetTimeout = options.resetTimeout || 60000; // 60 seconds
    this.serviceName = options.serviceName || 'default';

    this.state = 'CLOSED'; // CLOSED, OPEN, HALF_OPEN
    this.failureCount = 0;
    this.nextAttempt = Date.now();
    this.successCount = 0;

    logger.info(`Circuit breaker initialized for ${this.serviceName}`);
  }

  /**
   * Execute a function with circuit breaker protection
   */
  async execute(fn, ...args) {
    if (this.state === 'OPEN') {
      if (Date.now() < this.nextAttempt) {
        const error = new Error(`Circuit breaker is OPEN for ${this.serviceName}`);
        error.code = 'CIRCUIT_OPEN';
        logger.warn(`Circuit breaker OPEN: ${this.serviceName}`);
        metrics.updateCircuitBreakerState(this.serviceName, 'open');
        throw error;
      }

      // Try to recover
      this.state = 'HALF_OPEN';
      logger.info(`Circuit breaker entering HALF_OPEN state: ${this.serviceName}`);
      metrics.updateCircuitBreakerState(this.serviceName, 'half-open');
    }

    try {
      // Execute with timeout
      const result = await Promise.race([
        fn(...args),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Timeout')), this.timeout)
        ),
      ]);

      // Success
      this.onSuccess();
      return result;
    } catch (error) {
      // Failure
      this.onFailure(error);
      throw error;
    }
  }

  /**
   * Handle successful execution
   */
  onSuccess() {
    this.failureCount = 0;

    if (this.state === 'HALF_OPEN') {
      this.successCount++;

      if (this.successCount >= 2) {
        this.state = 'CLOSED';
        this.successCount = 0;
        logger.info(`Circuit breaker CLOSED: ${this.serviceName}`);
        metrics.updateCircuitBreakerState(this.serviceName, 'closed');
      }
    }
  }

  /**
   * Handle failed execution
   */
  onFailure(error) {
    this.failureCount++;
    logger.warn(`Circuit breaker failure (${this.failureCount}/${this.failureThreshold}): ${this.serviceName}`, {
      error: error.message,
    });

    if (this.failureCount >= this.failureThreshold || this.state === 'HALF_OPEN') {
      this.state = 'OPEN';
      this.nextAttempt = Date.now() + this.resetTimeout;
      logger.error(`Circuit breaker OPEN: ${this.serviceName}`);
      metrics.updateCircuitBreakerState(this.serviceName, 'open');
    }
  }

  /**
   * Get current state
   */
  getState() {
    return {
      state: this.state,
      failureCount: this.failureCount,
      successCount: this.successCount,
      nextAttempt: this.nextAttempt,
    };
  }

  /**
   * Reset circuit breaker
   */
  reset() {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.successCount = 0;
    this.nextAttempt = Date.now();
    logger.info(`Circuit breaker reset: ${this.serviceName}`);
    metrics.updateCircuitBreakerState(this.serviceName, 'closed');
  }
}

/**
 * Retry logic with exponential backoff
 */
class RetryPolicy {
  constructor(options = {}) {
    this.maxRetries = options.maxRetries || 3;
    this.initialDelay = options.initialDelay || 1000; // 1 second
    this.maxDelay = options.maxDelay || 30000; // 30 seconds
    this.factor = options.factor || 2;
    this.retryableErrors = options.retryableErrors || ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND'];
  }

  /**
   * Execute function with retry logic
   */
  async execute(fn, ...args) {
    let lastError;
    let delay = this.initialDelay;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await fn(...args);
      } catch (error) {
        lastError = error;

        // Check if error is retryable
        if (!this.isRetryable(error) || attempt === this.maxRetries) {
          throw error;
        }

        // Log retry attempt
        logger.warn(`Retry attempt ${attempt + 1}/${this.maxRetries}`, {
          error: error.message,
          delay,
        });

        // Wait before retry
        await this.sleep(delay);

        // Calculate next delay with exponential backoff
        delay = Math.min(delay * this.factor, this.maxDelay);
      }
    }

    throw lastError;
  }

  /**
   * Check if error is retryable
   */
  isRetryable(error) {
    if (error.code && this.retryableErrors.includes(error.code)) {
      return true;
    }

    if (error.status >= 500 && error.status < 600) {
      return true;
    }

    return false;
  }

  /**
   * Sleep utility
   */
  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * Bulkhead Pattern - Limit concurrent executions
 */
class Bulkhead {
  constructor(options = {}) {
    this.maxConcurrent = options.maxConcurrent || 10;
    this.maxQueue = options.maxQueue || 100;
    this.name = options.name || 'default';

    this.running = 0;
    this.queue = [];

    logger.info(`Bulkhead initialized: ${this.name} (max: ${this.maxConcurrent})`);
  }

  /**
   * Execute function with bulkhead protection
   */
  async execute(fn, ...args) {
    // Check if we can execute immediately
    if (this.running < this.maxConcurrent) {
      return this.run(fn, ...args);
    }

    // Check if queue is full
    if (this.queue.length >= this.maxQueue) {
      const error = new Error(`Bulkhead queue full: ${this.name}`);
      error.code = 'BULKHEAD_FULL';
      throw error;
    }

    // Add to queue
    return new Promise((resolve, reject) => {
      this.queue.push({ fn, args, resolve, reject });
      metrics.updateQueueSize(this.name, this.queue.length);
    });
  }

  /**
   * Run function
   */
  async run(fn, ...args) {
    this.running++;
    metrics.updateActiveConnections(this.name, this.running);

    try {
      const result = await fn(...args);
      this.onComplete();
      return result;
    } catch (error) {
      this.onComplete();
      throw error;
    }
  }

  /**
   * Handle completion
   */
  onComplete() {
    this.running--;
    metrics.updateActiveConnections(this.name, this.running);

    // Process queue
    if (this.queue.length > 0 && this.running < this.maxConcurrent) {
      const { fn, args, resolve, reject } = this.queue.shift();
      metrics.updateQueueSize(this.name, this.queue.length);

      this.run(fn, ...args)
        .then(resolve)
        .catch(reject);
    }
  }

  /**
   * Get current stats
   */
  getStats() {
    return {
      running: this.running,
      queued: this.queue.length,
      maxConcurrent: this.maxConcurrent,
      maxQueue: this.maxQueue,
    };
  }
}

/**
 * Timeout utility
 */
const withTimeout = async (promise, timeoutMs, errorMessage = 'Operation timed out') => {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(errorMessage)), timeoutMs)
    ),
  ]);
};

module.exports = {
  CircuitBreaker,
  RetryPolicy,
  Bulkhead,
  withTimeout,
};
