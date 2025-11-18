require('dotenv').config();
const CentralOrchestrator = require('./workflows/orchestrator');
const { logger } = require('./utils/logger');
const db = require('./database/client');

/**
 * ENTRGO España Platform - Main Entry Point
 *
 * This is the main entry point for the ENTRGO España platform.
 * It initializes the Central Orchestrator and all workflows.
 */

async function startApplication() {
  try {
    logger.info('='.repeat(60));
    logger.info('ENTRGO España Platform Starting...');
    logger.info('='.repeat(60));

    // Validate environment variables
    const requiredEnvVars = [
      'DATABASE_URL',
      'REDIS_URL',
      'JWT_SECRET',
      'STRIPE_SECRET_KEY',
    ];

    const missing = requiredEnvVars.filter((varName) => !process.env[varName]);

    if (missing.length > 0) {
      logger.error('Missing required environment variables:', missing);
      process.exit(1);
    }

    // Test database connection
    logger.info('Testing database connection...');
    await db.testConnection();
    logger.info('✓ Database connected');

    // Initialize Central Orchestrator
    logger.info('Initializing Central Orchestrator...');
    const orchestrator = new CentralOrchestrator();

    // Start server
    const port = process.env.PORT || 3000;
    orchestrator.start(port);

    logger.info('='.repeat(60));
    logger.info(`✓ ENTRGO España Platform is running on port ${port}`);
    logger.info('='.repeat(60));
    logger.info('');
    logger.info('Available endpoints:');
    logger.info(`  - Health: http://localhost:${port}/health`);
    logger.info(`  - Metrics: http://localhost:${port}/metrics`);
    logger.info(`  - Events: http://localhost:${port}/events`);
    logger.info(`  - Webhooks: http://localhost:${port}/webhooks/:service`);
    logger.info('');
    logger.info('='.repeat(60));
  } catch (error) {
    logger.error('Failed to start application:', error);
    process.exit(1);
  }
}

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

// Start the application
startApplication();
