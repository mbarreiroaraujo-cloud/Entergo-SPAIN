const EmailClient = require('../integrations/email');
const WhatsAppClient = require('../integrations/whatsapp');
const SMSClient = require('../integrations/sms');
const User = require('../database/models/User');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');
const { isQuietHours, getOptimalSendTime, groupBy } = require('../utils/helpers');
const db = require('../database/client');

/**
 * Multi-channel Notification Engine
 */
class NotificationEngine {
  constructor() {
    this.channels = {
      email: new EmailClient(),
      whatsapp: new WhatsAppClient(),
      sms: new SMSClient(),
    };

    this.templates = this.loadTemplates();
    logger.info('Notification Engine initialized');
  }

  /**
   * Send notification
   */
  async send(notification) {
    try {
      const {
        userId,
        template,
        data = {},
        channel = 'email',
        priority = 'P2',
        scheduledFor = null,
      } = notification;

      // Validate priority
      if (!['P0', 'P1', 'P2', 'P3'].includes(priority)) {
        throw new Error('Invalid priority');
      }

      // Get user preferences
      const user = await User.findById(userId);
      if (!user) {
        throw new Error('User not found');
      }

      // Check quiet hours for non-urgent notifications
      if (priority !== 'P0' && isQuietHours(user.timezone)) {
        const optimalTime = getOptimalSendTime(user.timezone);
        return await this.schedule(notification, optimalTime);
      }

      // Select optimal channel
      const selectedChannel = this.selectChannel(channel, user, priority);

      // Render template
      const content = this.renderTemplate(template, data, user.language);

      // Send with fallback
      const result = await this.sendWithFallback(selectedChannel, content, user, notification);

      // Track delivery
      await this.trackDelivery(notification, selectedChannel, result);

      // Update metrics
      metrics.trackNotification(selectedChannel, template, result.success ? 'sent' : 'failed');

      return {
        success: true,
        channel: selectedChannel,
        messageId: result.messageId,
      };
    } catch (error) {
      logger.error('Notification send error:', error);
      metrics.trackError('notification', 'warning');

      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Select optimal channel based on preferences and priority
   */
  selectChannel(requestedChannel, user, priority) {
    // P0 (urgent) - always use fastest available
    if (priority === 'P0') {
      if (user.phone) return 'sms';
      return 'email';
    }

    // Use requested channel if available
    if (requestedChannel === 'whatsapp' && user.phone) {
      return 'whatsapp';
    }

    if (requestedChannel === 'sms' && user.phone) {
      return 'sms';
    }

    // Default to email
    return 'email';
  }

  /**
   * Send with fallback to alternative channels
   */
  async sendWithFallback(primaryChannel, content, user, notification) {
    try {
      // Try primary channel
      const result = await this.sendToChannel(primaryChannel, content, user);

      if (result.success) {
        return result;
      }

      // Fallback to alternative channel
      const fallbackChannel = this.getFallbackChannel(primaryChannel, user);

      if (fallbackChannel) {
        logger.info('Using fallback channel', {
          primary: primaryChannel,
          fallback: fallbackChannel,
        });

        return await this.sendToChannel(fallbackChannel, content, user);
      }

      throw new Error('All channels failed');
    } catch (error) {
      logger.error('Send with fallback error:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Send to specific channel
   */
  async sendToChannel(channel, content, user) {
    const client = this.channels[channel];

    if (!client) {
      throw new Error(`Unknown channel: ${channel}`);
    }

    switch (channel) {
      case 'email':
        return await client.send(user.email, content.subject, content.html, {
          template: content.template,
        });

      case 'whatsapp':
        return await client.sendMessage(user.phone, content.text);

      case 'sms':
        return await client.send(user.phone, content.text);

      default:
        throw new Error(`Unsupported channel: ${channel}`);
    }
  }

  /**
   * Get fallback channel
   */
  getFallbackChannel(primaryChannel, user) {
    const fallbackMap = {
      whatsapp: user.phone ? 'sms' : 'email',
      sms: 'email',
      email: user.phone ? 'sms' : null,
    };

    return fallbackMap[primaryChannel];
  }

  /**
   * Render template with data
   */
  renderTemplate(templateName, data, language = 'es') {
    const template = this.templates[templateName]?.[language] || this.templates[templateName]?.es;

    if (!template) {
      logger.warn('Template not found', { templateName, language });
      return {
        subject: 'Notificación ENTRGO',
        text: 'Tiene una nueva notificación de ENTRGO España.',
        html: '<p>Tiene una nueva notificación de ENTRGO España.</p>',
        template: templateName,
      };
    }

    // Simple template variable replacement
    let subject = template.subject;
    let text = template.text;
    let html = template.html;

    Object.keys(data).forEach((key) => {
      const value = data[key];
      subject = subject.replace(new RegExp(`{{${key}}}`, 'g'), value);
      text = text.replace(new RegExp(`{{${key}}}`, 'g'), value);
      html = html.replace(new RegExp(`{{${key}}}`, 'g'), value);
    });

    return {
      subject,
      text,
      html,
      template: templateName,
    };
  }

  /**
   * Load notification templates
   */
  loadTemplates() {
    return {
      appointment_reminder: {
        es: {
          subject: 'Recordatorio: Cita el {{date}}',
          text: 'Recordatorio: Tiene una cita el {{date}} en {{location}}.',
          html: '<p>Recordatorio: Tiene una cita el <strong>{{date}}</strong> en {{location}}.</p>',
        },
        en: {
          subject: 'Reminder: Appointment on {{date}}',
          text: 'Reminder: You have an appointment on {{date}} at {{location}}.',
          html: '<p>Reminder: You have an appointment on <strong>{{date}}</strong> at {{location}}.</p>',
        },
      },
      document_approved: {
        es: {
          subject: 'Documento Aprobado',
          text: 'Su documento "{{documentName}}" ha sido aprobado.',
          html: '<p>Su documento "<strong>{{documentName}}</strong>" ha sido aprobado.</p>',
        },
        en: {
          subject: 'Document Approved',
          text: 'Your document "{{documentName}}" has been approved.',
          html: '<p>Your document "<strong>{{documentName}}</strong>" has been approved.</p>',
        },
      },
      payment_reminder: {
        es: {
          subject: 'Recordatorio de Pago',
          text: 'Tiene un pago pendiente de {{amount}} {{currency}}.',
          html: '<p>Tiene un pago pendiente de <strong>{{amount}} {{currency}}</strong>.</p>',
        },
      },
    };
  }

  /**
   * Schedule notification for later
   */
  async schedule(notification, scheduledFor) {
    const query = `
      INSERT INTO notifications (
        user_id, template, channel, priority, data, scheduled_for, status
      )
      VALUES ($1, $2, $3, $4, $5, $6, 'scheduled')
      RETURNING *
    `;

    const result = await db.query(query, [
      notification.userId,
      notification.template,
      notification.channel || 'email',
      notification.priority || 'P2',
      JSON.stringify(notification.data || {}),
      scheduledFor.toDate(),
    ], 'insert', 'notifications');

    logger.info('Notification scheduled', {
      notificationId: result.rows[0].id,
      scheduledFor,
    });

    return {
      success: true,
      scheduled: true,
      scheduledFor,
    };
  }

  /**
   * Track notification delivery
   */
  async trackDelivery(notification, channel, result) {
    const query = `
      INSERT INTO notifications (
        user_id, template, channel, status, data
      )
      VALUES ($1, $2, $3, $4, $5)
    `;

    await db.query(query, [
      notification.userId,
      notification.template,
      channel,
      result.success ? 'sent' : 'failed',
      JSON.stringify({
        ...notification.data,
        messageId: result.messageId,
        error: result.error,
      }),
    ], 'insert', 'notifications');
  }

  /**
   * Create and send digest of multiple notifications
   */
  async createDigest(userId, notifications) {
    try {
      // Group notifications by type
      const grouped = groupBy(notifications, 'template');

      // Build digest content
      const digestContent = {
        subject: `Resumen de ${notifications.length} notificaciones - ENTRGO`,
        text: `Tiene ${notifications.length} notificaciones pendientes.`,
        html: this.buildDigestHTML(grouped, notifications.length),
        template: 'notification_digest',
      };

      const user = await User.findById(userId);

      // Send digest
      const result = await this.channels.email.send(
        user.email,
        digestContent.subject,
        digestContent.html,
        { template: 'digest' }
      );

      logger.info('Digest sent', { userId, count: notifications.length });

      return result;
    } catch (error) {
      logger.error('Digest creation error:', error);
      throw error;
    }
  }

  /**
   * Build digest HTML
   */
  buildDigestHTML(grouped, totalCount) {
    let html = `<h2>Resumen de Notificaciones</h2><p>Tiene ${totalCount} notificaciones:</p><ul>`;

    Object.keys(grouped).forEach((template) => {
      html += `<li>${template}: ${grouped[template].length}</li>`;
    });

    html += '</ul>';

    return html;
  }

  /**
   * Handle method for orchestrator
   */
  async handle(payload, context) {
    return await this.send(payload);
  }
}

module.exports = NotificationEngine;
