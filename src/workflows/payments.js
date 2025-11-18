const Stripe = require('stripe');
const crypto = require('crypto');
const Payment = require('../database/models/Payment');
const User = require('../database/models/User');
const EmailClient = require('../integrations/email');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');

/**
 * Payment Processing Workflow (Stripe Integration)
 */
class PaymentProcessor {
  constructor() {
    this.stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    this.webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    this.email = new EmailClient();

    logger.info('Payment Processor initialized');
  }

  /**
   * Handle Stripe webhook events
   */
  async handleWebhook(rawBody, signature) {
    try {
      // Validate webhook signature
      const event = this.validateWebhookSignature(rawBody, signature);

      // Check idempotency
      const EventLog = require('../database/models/EventLog');
      const isProcessed = await EventLog.isProcessed(event.id);

      if (isProcessed) {
        logger.info('Webhook already processed', { eventId: event.id });
        return { status: 'already_processed' };
      }

      // Create event log
      await EventLog.create(event.id, event.type, event.data);

      logger.info('Processing webhook', {
        eventId: event.id,
        eventType: event.type,
      });

      // Process based on event type
      let result;
      switch (event.type) {
        case 'payment_intent.succeeded':
          result = await this.handlePaymentSuccess(event.data.object);
          break;

        case 'payment_intent.payment_failed':
          result = await this.handlePaymentFailure(event.data.object);
          break;

        case 'customer.subscription.created':
        case 'customer.subscription.updated':
          result = await this.handleSubscriptionChange(event.data.object);
          break;

        case 'invoice.payment_failed':
          result = await this.handleFailedInvoice(event.data.object);
          break;

        default:
          logger.info('Unhandled webhook event', { eventType: event.type });
          result = { status: 'ignored' };
      }

      // Update event log
      await EventLog.updateResult(event.id, result, 'completed');

      return result;
    } catch (error) {
      logger.error('Webhook processing error:', error);
      metrics.trackError('payment_webhook', 'critical');
      throw error;
    }
  }

  /**
   * Validate Stripe webhook signature
   */
  validateWebhookSignature(rawBody, signature) {
    try {
      return this.stripe.webhooks.constructEvent(
        rawBody,
        signature,
        this.webhookSecret
      );
    } catch (error) {
      logger.error('Webhook signature validation failed:', error);
      throw new Error('Invalid webhook signature');
    }
  }

  /**
   * Handle successful payment
   */
  async handlePaymentSuccess(paymentIntent) {
    try {
      const userId = paymentIntent.metadata.userId;
      const tier = paymentIntent.metadata.tier;

      logger.info('Payment succeeded', {
        paymentIntentId: paymentIntent.id,
        userId,
        amount: paymentIntent.amount,
      });

      // Create payment record
      await Payment.create({
        userId,
        stripePaymentIntentId: paymentIntent.id,
        amount: paymentIntent.amount,
        currency: paymentIntent.currency,
        status: 'succeeded',
        tier,
        metadata: paymentIntent.metadata,
      });

      // Activate tier for user
      await User.update(userId, { tier });

      // Generate invoice
      const invoice = await this.generateInvoice(paymentIntent);

      // Send confirmation email
      const user = await User.findById(userId);
      await this.email.sendPaymentConfirmation(user, {
        amount: paymentIntent.amount,
        currency: paymentIntent.currency,
        tier,
      }, invoice);

      // Track metrics
      metrics.trackRevenue(paymentIntent.amount, paymentIntent.currency, tier);
      metrics.trackPaymentSuccess(tier, paymentIntent.currency);

      return {
        success: true,
        paymentId: paymentIntent.id,
        invoiceId: invoice.id,
      };
    } catch (error) {
      logger.error('Payment success handling error:', error);
      metrics.trackError('payment_success', 'critical');
      throw error;
    }
  }

  /**
   * Handle failed payment
   */
  async handlePaymentFailure(paymentIntent) {
    try {
      const userId = paymentIntent.metadata.userId;
      const tier = paymentIntent.metadata.tier;

      logger.warn('Payment failed', {
        paymentIntentId: paymentIntent.id,
        userId,
        reason: paymentIntent.last_payment_error?.message,
      });

      // Create/update payment record
      const existingPayment = await Payment.findByStripeId(paymentIntent.id);

      if (existingPayment) {
        await Payment.updateStatus(paymentIntent.id, 'failed');
      } else {
        await Payment.create({
          userId,
          stripePaymentIntentId: paymentIntent.id,
          amount: paymentIntent.amount,
          currency: paymentIntent.currency,
          status: 'failed',
          tier,
          metadata: {
            ...paymentIntent.metadata,
            error: paymentIntent.last_payment_error?.message,
          },
        });
      }

      // Track metrics
      metrics.trackPaymentFailure(
        paymentIntent.last_payment_error?.code || 'unknown',
        tier
      );

      // Implement smart retry
      await this.implementSmartRetry(
        paymentIntent.payment_method,
        paymentIntent.amount,
        userId
      );

      return {
        success: false,
        paymentId: paymentIntent.id,
        error: paymentIntent.last_payment_error?.message,
      };
    } catch (error) {
      logger.error('Payment failure handling error:', error);
      throw error;
    }
  }

  /**
   * Handle subscription changes
   */
  async handleSubscriptionChange(subscription) {
    logger.info('Subscription changed', {
      subscriptionId: subscription.id,
      status: subscription.status,
    });

    const userId = subscription.metadata.userId;
    const tier = subscription.metadata.tier || 'premium';

    // Update user tier
    await User.update(userId, { tier });

    return {
      success: true,
      subscriptionId: subscription.id,
      status: subscription.status,
    };
  }

  /**
   * Handle failed invoice
   */
  async handleFailedInvoice(invoice) {
    logger.warn('Invoice payment failed', {
      invoiceId: invoice.id,
      customerId: invoice.customer,
    });

    // Send notification to user about failed invoice
    // Implementation would go here

    return {
      success: false,
      invoiceId: invoice.id,
    };
  }

  /**
   * Generate invoice
   */
  async generateInvoice(paymentIntent) {
    // In production, this would generate a proper PDF invoice
    return {
      id: `INV-${Date.now()}`,
      amount: paymentIntent.amount,
      currency: paymentIntent.currency,
      date: new Date().toISOString(),
      pdfUrl: null,
    };
  }

  /**
   * Implement smart retry for failed payments
   */
  async implementSmartRetry(paymentMethodId, amount, userId) {
    const retrySchedule = [
      { day: 3, amount: amount },
      { day: 5, amount: amount },
      { day: 7, amount: Math.floor(amount * 0.95) }, // 5% discount
      { day: 14, amount: Math.floor(amount * 0.90) }, // 10% discount
    ];

    logger.info('Smart retry scheduled', {
      userId,
      attempts: retrySchedule.length,
    });

    // In production, schedule these retries with a job queue
    return retrySchedule;
  }

  /**
   * Create payment intent
   */
  async createPaymentIntent(amount, currency, metadata) {
    try {
      const paymentIntent = await this.stripe.paymentIntents.create({
        amount,
        currency,
        metadata,
        automatic_payment_methods: {
          enabled: true,
        },
      });

      logger.info('Payment intent created', {
        paymentIntentId: paymentIntent.id,
        amount,
        currency,
      });

      return {
        success: true,
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
      };
    } catch (error) {
      logger.error('Create payment intent error:', error);
      throw error;
    }
  }

  /**
   * Handle method for orchestrator
   */
  async handle(payload, context) {
    if (payload.action === 'create') {
      return await this.createPaymentIntent(
        payload.amount,
        payload.currency || 'EUR',
        payload.metadata
      );
    }

    throw new Error('Unknown payment action');
  }
}

module.exports = PaymentProcessor;
