const twilio = require('twilio');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');
const { CircuitBreaker } = require('../utils/resilience');

/**
 * SMS Integration via Twilio
 */
class SMSClient {
  constructor() {
    this.accountSid = process.env.TWILIO_ACCOUNT_SID;
    this.authToken = process.env.TWILIO_AUTH_TOKEN;
    this.phoneNumber = process.env.TWILIO_PHONE_NUMBER;

    if (this.accountSid && this.authToken) {
      this.client = twilio(this.accountSid, this.authToken);
      this.circuitBreaker = new CircuitBreaker({ serviceName: 'sms' });
      logger.info('SMS client initialized');
    } else {
      logger.warn('Twilio credentials not configured');
      this.client = null;
    }
  }

  /**
   * Send SMS
   */
  async send(to, message, options = {}) {
    if (!this.client) {
      logger.error('SMS client not initialized');
      return { success: false, error: 'SMS service not configured' };
    }

    const startTime = Date.now();

    try {
      const result = await this.circuitBreaker.execute(async () => {
        return await this.client.messages.create({
          from: this.phoneNumber,
          to,
          body: message,
          ...options,
        });
      });

      const duration = (Date.now() - startTime) / 1000;

      logger.info('SMS sent successfully', {
        to: this.maskPhone(to),
        messageId: result.sid,
        duration,
      });

      metrics.trackNotification('sms', 'text_message', 'sent');

      return {
        success: true,
        messageId: result.sid,
        status: result.status,
      };
    } catch (error) {
      logger.error('SMS send error:', error);
      metrics.trackNotification('sms', 'text_message', 'failed');
      metrics.trackError('sms', 'warning');

      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Send verification code
   */
  async sendVerificationCode(to, code) {
    const message = `Tu código de verificación ENTRGO es: ${code}. Este código expira en 10 minutos.`;

    return await this.send(to, message, {
      template: 'verification_code',
    });
  }

  /**
   * Send appointment reminder
   */
  async sendAppointmentReminder(to, appointmentDate, location) {
    const message = `Recordatorio: Tienes una cita el ${appointmentDate} en ${location}. - ENTRGO España`;

    return await this.send(to, message, {
      template: 'appointment_reminder',
    });
  }

  /**
   * Send payment notification
   */
  async sendPaymentNotification(to, amount, currency) {
    const message = `Tu pago de ${amount} ${currency} ha sido procesado exitosamente. Gracias por confiar en ENTRGO España.`;

    return await this.send(to, message, {
      template: 'payment_notification',
    });
  }

  /**
   * Get message status
   */
  async getStatus(messageId) {
    if (!this.client) {
      return { success: false, error: 'SMS service not configured' };
    }

    try {
      const message = await this.client.messages(messageId).fetch();

      return {
        success: true,
        status: message.status,
        errorCode: message.errorCode,
        errorMessage: message.errorMessage,
        price: message.price,
        priceUnit: message.priceUnit,
      };
    } catch (error) {
      logger.error('SMS status check error:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Validate phone number
   */
  async validatePhoneNumber(phoneNumber) {
    if (!this.client) {
      return { valid: false, error: 'SMS service not configured' };
    }

    try {
      const lookup = await this.client.lookups.v1.phoneNumbers(phoneNumber).fetch();

      return {
        valid: true,
        phoneNumber: lookup.phoneNumber,
        countryCode: lookup.countryCode,
        nationalFormat: lookup.nationalFormat,
      };
    } catch (error) {
      logger.error('Phone validation error:', error);
      return {
        valid: false,
        error: error.message,
      };
    }
  }

  /**
   * Mask phone number for logging
   */
  maskPhone(phone) {
    if (!phone || phone.length < 4) return phone;
    return phone.slice(0, -4).replace(/\d/g, '*') + phone.slice(-4);
  }

  /**
   * Check if SMS length is valid (160 chars for single SMS)
   */
  isValidLength(message) {
    return message.length <= 160;
  }

  /**
   * Calculate SMS count (160 chars per SMS)
   */
  calculateSMSCount(message) {
    return Math.ceil(message.length / 160);
  }

  /**
   * Truncate message to fit in one SMS
   */
  truncateToSMS(message) {
    if (message.length <= 160) return message;
    return message.substring(0, 157) + '...';
  }
}

module.exports = SMSClient;
