const twilio = require('twilio');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');
const { CircuitBreaker } = require('../utils/resilience');

/**
 * WhatsApp Business Integration via Twilio
 */
class WhatsAppClient {
  constructor() {
    this.accountSid = process.env.TWILIO_ACCOUNT_SID;
    this.authToken = process.env.TWILIO_AUTH_TOKEN;
    this.whatsappNumber = process.env.TWILIO_WHATSAPP_NUMBER;

    if (this.accountSid && this.authToken) {
      this.client = twilio(this.accountSid, this.authToken);
      this.circuitBreaker = new CircuitBreaker({ serviceName: 'whatsapp' });
      logger.info('WhatsApp client initialized');
    } else {
      logger.warn('WhatsApp credentials not configured');
      this.client = null;
    }
  }

  /**
   * Send WhatsApp message
   */
  async sendMessage(to, message, options = {}) {
    if (!this.client) {
      logger.error('WhatsApp client not initialized');
      return { success: false, error: 'WhatsApp not configured' };
    }

    const startTime = Date.now();

    try {
      const result = await this.circuitBreaker.execute(async () => {
        return await this.client.messages.create({
          from: this.whatsappNumber,
          to: `whatsapp:${to}`,
          body: message,
          ...options,
        });
      });

      const duration = (Date.now() - startTime) / 1000;

      logger.info('WhatsApp message sent', {
        to,
        messageId: result.sid,
        duration,
      });

      metrics.trackNotification('whatsapp', 'text_message', 'sent');

      return {
        success: true,
        messageId: result.sid,
        status: result.status,
      };
    } catch (error) {
      logger.error('WhatsApp send error:', error);
      metrics.trackNotification('whatsapp', 'text_message', 'failed');
      metrics.trackError('whatsapp', 'warning');

      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Send template message
   */
  async sendTemplate(to, templateName, variables = []) {
    if (!this.client) {
      return { success: false, error: 'WhatsApp not configured' };
    }

    try {
      const result = await this.client.messages.create({
        from: this.whatsappNumber,
        to: `whatsapp:${to}`,
        contentSid: templateName,
        contentVariables: JSON.stringify(variables),
      });

      logger.info('WhatsApp template sent', {
        to,
        template: templateName,
        messageId: result.sid,
      });

      metrics.trackNotification('whatsapp', templateName, 'sent');

      return {
        success: true,
        messageId: result.sid,
      };
    } catch (error) {
      logger.error('WhatsApp template error:', error);
      metrics.trackNotification('whatsapp', templateName, 'failed');

      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Send media message
   */
  async sendMedia(to, mediaUrl, caption = '') {
    if (!this.client) {
      return { success: false, error: 'WhatsApp not configured' };
    }

    try {
      const result = await this.client.messages.create({
        from: this.whatsappNumber,
        to: `whatsapp:${to}`,
        body: caption,
        mediaUrl: [mediaUrl],
      });

      logger.info('WhatsApp media sent', {
        to,
        mediaUrl,
        messageId: result.sid,
      });

      metrics.trackNotification('whatsapp', 'media_message', 'sent');

      return {
        success: true,
        messageId: result.sid,
      };
    } catch (error) {
      logger.error('WhatsApp media error:', error);
      metrics.trackNotification('whatsapp', 'media_message', 'failed');

      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Get message status
   */
  async getMessageStatus(messageId) {
    if (!this.client) {
      return { success: false, error: 'WhatsApp not configured' };
    }

    try {
      const message = await this.client.messages(messageId).fetch();

      return {
        success: true,
        status: message.status,
        errorCode: message.errorCode,
        errorMessage: message.errorMessage,
      };
    } catch (error) {
      logger.error('WhatsApp status check error:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Validate phone number format
   */
  isValidPhoneNumber(phone) {
    // International format: +[country code][number]
    const regex = /^\+[1-9]\d{1,14}$/;
    return regex.test(phone);
  }

  /**
   * Format phone number for WhatsApp
   */
  formatPhoneNumber(phone) {
    // Remove all non-digit characters except +
    let formatted = phone.replace(/[^\d+]/g, '');

    // Ensure it starts with +
    if (!formatted.startsWith('+')) {
      formatted = '+' + formatted;
    }

    return formatted;
  }
}

module.exports = WhatsAppClient;
