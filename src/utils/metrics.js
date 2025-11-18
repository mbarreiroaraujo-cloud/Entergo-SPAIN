const prometheus = require('prom-client');
const { logger } = require('./logger');

// Register default metrics
prometheus.collectDefaultMetrics({ timeout: 5000 });

class MetricsCollector {
  constructor() {
    // Business metrics
    this.userSignups = new prometheus.Counter({
      name: 'entrgo_user_signups_total',
      help: 'Total number of user signups',
      labelNames: ['nationality', 'tier'],
    });

    this.revenue = new prometheus.Counter({
      name: 'entrgo_revenue_total',
      help: 'Total revenue processed in cents',
      labelNames: ['currency', 'tier'],
    });

    this.botInteractions = new prometheus.Histogram({
      name: 'entrgo_bot_interaction_duration_seconds',
      help: 'Carmen bot interaction duration in seconds',
      labelNames: ['language', 'intent'],
      buckets: [0.1, 0.5, 1, 2, 5, 10],
    });

    this.paymentSuccess = new prometheus.Counter({
      name: 'entrgo_payment_success_total',
      help: 'Successful payments',
      labelNames: ['tier', 'currency'],
    });

    this.paymentFailure = new prometheus.Counter({
      name: 'entrgo_payment_failure_total',
      help: 'Failed payments',
      labelNames: ['reason', 'tier'],
    });

    this.notificationsSent = new prometheus.Counter({
      name: 'entrgo_notifications_sent_total',
      help: 'Total notifications sent',
      labelNames: ['channel', 'template', 'status'],
    });

    this.onboardingProgress = new prometheus.Gauge({
      name: 'entrgo_onboarding_progress',
      help: 'Current onboarding progress percentage',
      labelNames: ['user_id', 'nationality'],
    });

    // Technical metrics
    this.httpDuration = new prometheus.Histogram({
      name: 'http_request_duration_seconds',
      help: 'Duration of HTTP requests in seconds',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.01, 0.05, 0.1, 0.5, 1, 2, 5],
    });

    this.httpRequestsTotal = new prometheus.Counter({
      name: 'http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'route', 'status'],
    });

    this.dbQueryDuration = new prometheus.Histogram({
      name: 'db_query_duration_seconds',
      help: 'Database query duration in seconds',
      labelNames: ['query_type', 'table'],
      buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1],
    });

    this.cacheHits = new prometheus.Counter({
      name: 'cache_hits_total',
      help: 'Total cache hits',
      labelNames: ['cache_name'],
    });

    this.cacheMisses = new prometheus.Counter({
      name: 'cache_misses_total',
      help: 'Total cache misses',
      labelNames: ['cache_name'],
    });

    this.activeConnections = new prometheus.Gauge({
      name: 'active_connections',
      help: 'Number of active connections',
      labelNames: ['type'],
    });

    this.queueSize = new prometheus.Gauge({
      name: 'queue_size',
      help: 'Current queue size',
      labelNames: ['queue_name'],
    });

    this.errorRate = new prometheus.Counter({
      name: 'errors_total',
      help: 'Total number of errors',
      labelNames: ['type', 'severity'],
    });

    this.circuitBreakerState = new prometheus.Gauge({
      name: 'circuit_breaker_state',
      help: 'Circuit breaker state (0=closed, 1=open, 2=half-open)',
      labelNames: ['service'],
    });

    logger.info('Metrics collector initialized');
  }

  /**
   * Middleware to track HTTP metrics
   */
  middleware(req, res, next) {
    const start = Date.now();

    // Track request
    res.on('finish', () => {
      const duration = (Date.now() - start) / 1000;
      const route = req.route ? req.route.path : req.path;

      this.httpDuration.labels(req.method, route, res.statusCode).observe(duration);
      this.httpRequestsTotal.labels(req.method, route, res.statusCode).inc();

      // Track errors
      if (res.statusCode >= 400) {
        const severity = res.statusCode >= 500 ? 'critical' : 'warning';
        this.errorRate.labels('http', severity).inc();
      }
    });

    next();
  }

  /**
   * Track user signup
   */
  trackSignup(nationality, tier = 'free') {
    this.userSignups.labels(nationality, tier).inc();
    logger.info(`User signup tracked: ${nationality} - ${tier}`);
  }

  /**
   * Track revenue
   */
  trackRevenue(amount, currency, tier) {
    this.revenue.labels(currency, tier).inc(amount);
    logger.info(`Revenue tracked: ${amount} ${currency} - ${tier}`);
  }

  /**
   * Track bot interaction
   */
  trackBotInteraction(duration, language, intent) {
    this.botInteractions.labels(language, intent).observe(duration);
  }

  /**
   * Track payment success
   */
  trackPaymentSuccess(tier, currency) {
    this.paymentSuccess.labels(tier, currency).inc();
  }

  /**
   * Track payment failure
   */
  trackPaymentFailure(reason, tier) {
    this.paymentFailure.labels(reason, tier).inc();
  }

  /**
   * Track notification
   */
  trackNotification(channel, template, status) {
    this.notificationsSent.labels(channel, template, status).inc();
  }

  /**
   * Update onboarding progress
   */
  updateOnboardingProgress(userId, nationality, percentage) {
    this.onboardingProgress.labels(userId, nationality).set(percentage);
  }

  /**
   * Track database query
   */
  trackDBQuery(queryType, table, duration) {
    this.dbQueryDuration.labels(queryType, table).observe(duration);
  }

  /**
   * Track cache hit
   */
  trackCacheHit(cacheName) {
    this.cacheHits.labels(cacheName).inc();
  }

  /**
   * Track cache miss
   */
  trackCacheMiss(cacheName) {
    this.cacheMisses.labels(cacheName).inc();
  }

  /**
   * Update active connections
   */
  updateActiveConnections(type, count) {
    this.activeConnections.labels(type).set(count);
  }

  /**
   * Update queue size
   */
  updateQueueSize(queueName, size) {
    this.queueSize.labels(queueName).set(size);
  }

  /**
   * Track error
   */
  trackError(type, severity = 'warning') {
    this.errorRate.labels(type, severity).inc();
  }

  /**
   * Update circuit breaker state
   */
  updateCircuitBreakerState(service, state) {
    // 0=closed, 1=open, 2=half-open
    const stateMap = { closed: 0, open: 1, 'half-open': 2 };
    this.circuitBreakerState.labels(service).set(stateMap[state] || 0);
  }

  /**
   * Get all metrics
   */
  async getMetrics() {
    return prometheus.register.metrics();
  }

  /**
   * Get metric by name
   */
  getMetric(name) {
    return prometheus.register.getSingleMetric(name);
  }

  /**
   * Clear all metrics (useful for testing)
   */
  clear() {
    prometheus.register.clear();
  }
}

// Export singleton instance
module.exports = new MetricsCollector();
