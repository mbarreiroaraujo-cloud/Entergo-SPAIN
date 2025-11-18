const express = require('express');
const { validateAPIKey, rateLimiter, sanitizeMiddleware } = require('../utils/security');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');
const { CircuitBreaker } = require('../utils/resilience');
const EventLog = require('../database/models/EventLog');
const { generateCorrelationId } = require('../utils/helpers');
const cache = require('../utils/cache');

/**
 * Central Orchestrator - Main event routing and coordination
 */
class CentralOrchestrator {
  constructor() {
    this.app = express();
    this.eventHandlers = new Map();
    this.circuitBreaker = new CircuitBreaker({ serviceName: 'orchestrator' });
    this.priorityQueues = new Map();

    this.setupMiddleware();
    this.setupRoutes();
    this.registerHandlers();

    logger.info('Central Orchestrator initialized');
  }

  /**
   * Setup Express middleware
   */
  setupMiddleware() {
    const helmet = require('helmet');
    const cors = require('cors');
    const compression = require('compression');
    const morgan = require('morgan');

    this.app.use(helmet());
    this.app.use(cors({
      origin: process.env.FRONTEND_URL || '*',
      credentials: true,
    }));
    this.app.use(compression());
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));
    this.app.use(morgan('combined', { stream: logger.stream }));

    // Security middleware
    this.app.use(sanitizeMiddleware);
    this.app.use(validateAPIKey);
    this.app.use(rateLimiter);

    // Metrics middleware
    this.app.use(metrics.middleware.bind(metrics));

    // Correlation ID middleware
    this.app.use((req, res, next) => {
      req.correlationId = req.headers['x-correlation-id'] || generateCorrelationId();
      res.setHeader('X-Correlation-ID', req.correlationId);
      next();
    });

    // Error handling middleware
    this.app.use(this.errorHandler.bind(this));
  }

  /**
   * Setup Express routes
   */
  setupRoutes() {
    // Health check
    this.app.get('/health', (req, res) => {
      res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
      });
    });

    // Metrics endpoint for Prometheus
    this.app.get('/metrics', async (req, res) => {
      try {
        const metricsData = await metrics.getMetrics();
        res.set('Content-Type', 'text/plain');
        res.send(metricsData);
      } catch (error) {
        logger.error('Metrics endpoint error:', error);
        res.status(500).send('Error retrieving metrics');
      }
    });

    // Event processing endpoint
    this.app.post('/events', this.handleEventRequest.bind(this));

    // Webhook endpoint
    this.app.post('/webhooks/:service', this.handleWebhook.bind(this));

    // Status endpoint
    this.app.get('/status/:eventId', this.getEventStatus.bind(this));

    // 404 handler
    this.app.use((req, res) => {
      res.status(404).json({ error: 'Not found' });
    });
  }

  /**
   * Register event handlers
   */
  registerHandlers() {
    // Import handlers
    const CarmenBot = require('./carmen-bot');
    const OnboardingAutomation = require('./onboarding');
    const PaymentProcessor = require('./payments');
    const NotificationEngine = require('./notifications');

    // Register handlers
    this.eventHandlers.set('bot_message', new CarmenBot());
    this.eventHandlers.set('onboarding_start', new OnboardingAutomation());
    this.eventHandlers.set('onboarding_progress', new OnboardingAutomation());
    this.eventHandlers.set('payment', new PaymentProcessor());
    this.eventHandlers.set('payment_webhook', new PaymentProcessor());
    this.eventHandlers.set('notification', new NotificationEngine());

    logger.info('Event handlers registered');
  }

  /**
   * Handle incoming event request
   */
  async handleEventRequest(req, res) {
    const { eventType, payload, idempotencyKey } = req.body;
    const correlationId = req.correlationId;

    try {
      // Validate input
      if (!eventType || !payload) {
        return res.status(400).json({
          error: 'Invalid request',
          message: 'eventType and payload are required',
        });
      }

      // Use idempotency key or correlation ID
      const eventId = idempotencyKey || correlationId;

      // Check if already processed (deduplication)
      const isProcessed = await EventLog.isProcessed(eventId);
      if (isProcessed) {
        const existingEvent = await EventLog.findById(eventId);
        logger.info(`Event already processed: ${eventId}`);

        return res.json({
          status: 'already_processed',
          eventId,
          result: existingEvent.result,
        });
      }

      // Create event log entry
      await EventLog.create(eventId, eventType, payload);

      // Calculate priority
      const priority = this.calculatePriority(eventType, payload);

      logger.info('Processing event', {
        eventId,
        eventType,
        priority,
        correlationId,
      });

      // Process event with circuit breaker
      const result = await this.handleEvent(eventType, payload, {
        eventId,
        correlationId,
        priority,
      });

      // Update event log with result
      await EventLog.updateResult(eventId, result, 'completed');

      res.json({
        status: 'success',
        eventId,
        result,
      });
    } catch (error) {
      logger.error('Event processing error:', error);
      metrics.trackError('event_processing', 'critical');

      // Update event log with error
      if (req.body.idempotencyKey || req.correlationId) {
        await EventLog.updateResult(
          req.body.idempotencyKey || req.correlationId,
          { error: error.message },
          'failed'
        );
      }

      res.status(500).json({
        error: 'Event processing failed',
        message: error.message,
        correlationId: req.correlationId,
      });
    }
  }

  /**
   * Handle event with circuit breaker protection
   */
  async handleEvent(eventType, payload, context) {
    return await this.circuitBreaker.execute(async () => {
      const handler = this.eventHandlers.get(eventType);

      if (!handler) {
        throw new Error(`No handler registered for event type: ${eventType}`);
      }

      // Check if handler has the handle method
      if (typeof handler.handle === 'function') {
        return await handler.handle(payload, context);
      } else if (typeof handler.processMessage === 'function') {
        // Carmen Bot
        return await handler.processMessage(payload, context);
      } else if (typeof handler.handleWebhook === 'function') {
        // Payment webhook
        return await handler.handleWebhook(payload, context);
      } else if (typeof handler.send === 'function') {
        // Notification
        return await handler.send(payload, context);
      } else {
        throw new Error(`Handler for ${eventType} does not have a valid method`);
      }
    });
  }

  /**
   * Calculate event priority
   */
  calculatePriority(eventType, payload) {
    const priorityMap = {
      payment: 'P0',
      payment_webhook: 'P0',
      bot_message: 'P1',
      onboarding_start: 'P1',
      onboarding_progress: 'P2',
      notification: 'P2',
      analytics: 'P3',
    };

    // Check for urgent flag in payload
    if (payload.urgent === true) {
      return 'P0';
    }

    return priorityMap[eventType] || 'P2';
  }

  /**
   * Handle webhook requests
   */
  async handleWebhook(req, res) {
    const { service } = req.params;
    const rawBody = JSON.stringify(req.body);
    const signature = req.headers['stripe-signature'] || req.headers['x-signature'];

    try {
      logger.info(`Webhook received from ${service}`);

      // Route to appropriate handler
      if (service === 'stripe') {
        const PaymentProcessor = require('./payments');
        const processor = new PaymentProcessor();
        const result = await processor.handleWebhook(rawBody, signature);

        return res.json(result);
      }

      res.status(400).json({ error: 'Unknown webhook service' });
    } catch (error) {
      logger.error('Webhook processing error:', error);
      res.status(500).json({ error: error.message });
    }
  }

  /**
   * Get event status
   */
  async getEventStatus(req, res) {
    const { eventId } = req.params;

    try {
      const event = await EventLog.findById(eventId);

      if (!event) {
        return res.status(404).json({ error: 'Event not found' });
      }

      res.json({
        eventId: event.event_id,
        eventType: event.event_type,
        status: event.status,
        result: event.result,
        createdAt: event.created_at,
        processedAt: event.processed_at,
      });
    } catch (error) {
      logger.error('Error getting event status:', error);
      res.status(500).json({ error: error.message });
    }
  }

  /**
   * Error handler middleware
   */
  errorHandler(err, req, res, next) {
    logger.error('Express error:', err);
    metrics.trackError('express', 'critical');

    res.status(err.status || 500).json({
      error: err.message || 'Internal server error',
      correlationId: req.correlationId,
    });
  }

  /**
   * Start the server
   */
  start(port = process.env.PORT || 3000) {
    this.server = this.app.listen(port, () => {
      logger.info(`Central Orchestrator listening on port ${port}`);
    });

    // Graceful shutdown
    process.on('SIGTERM', () => this.shutdown());
    process.on('SIGINT', () => this.shutdown());

    return this.server;
  }

  /**
   * Graceful shutdown
   */
  async shutdown() {
    logger.info('Shutting down gracefully...');

    if (this.server) {
      this.server.close(() => {
        logger.info('HTTP server closed');
      });
    }

    // Close database connections
    const db = require('../database/client');
    await db.close();

    // Close cache connections
    await cache.close();

    process.exit(0);
  }
}

module.exports = CentralOrchestrator;
