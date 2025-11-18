const sgMail = require('@sendgrid/mail');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');
const { CircuitBreaker } = require('../utils/resilience');

/**
 * Email Integration via SendGrid
 */
class EmailClient {
  constructor() {
    this.apiKey = process.env.SENDGRID_API_KEY;
    this.fromEmail = process.env.SENDGRID_FROM_EMAIL || 'noreply@entrgo.es';
    this.fromName = process.env.SENDGRID_FROM_NAME || 'ENTRGO España';

    if (this.apiKey) {
      sgMail.setApiKey(this.apiKey);
      this.circuitBreaker = new CircuitBreaker({ serviceName: 'email' });
      logger.info('Email client initialized');
    } else {
      logger.warn('SendGrid API key not configured');
    }
  }

  /**
   * Send email
   */
  async send(to, subject, html, options = {}) {
    if (!this.apiKey) {
      logger.error('SendGrid not configured');
      return { success: false, error: 'Email service not configured' };
    }

    const startTime = Date.now();

    try {
      const msg = {
        to,
        from: {
          email: options.fromEmail || this.fromEmail,
          name: options.fromName || this.fromName,
        },
        subject,
        html,
        text: options.text || this.htmlToText(html),
        replyTo: options.replyTo,
        attachments: options.attachments,
        categories: options.categories || ['entrgo'],
        customArgs: options.customArgs,
      };

      const result = await this.circuitBreaker.execute(async () => {
        return await sgMail.send(msg);
      });

      const duration = (Date.now() - startTime) / 1000;

      logger.info('Email sent successfully', {
        to,
        subject,
        duration,
      });

      metrics.trackNotification('email', options.template || 'generic', 'sent');

      return {
        success: true,
        messageId: result[0].headers['x-message-id'],
      };
    } catch (error) {
      logger.error('Email send error:', error);
      metrics.trackNotification('email', options.template || 'generic', 'failed');
      metrics.trackError('email', 'warning');

      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Send multiple emails
   */
  async sendMultiple(messages) {
    if (!this.apiKey) {
      return { success: false, error: 'Email service not configured' };
    }

    try {
      const formattedMessages = messages.map((msg) => ({
        to: msg.to,
        from: {
          email: msg.fromEmail || this.fromEmail,
          name: msg.fromName || this.fromName,
        },
        subject: msg.subject,
        html: msg.html,
        text: msg.text || this.htmlToText(msg.html),
      }));

      const result = await sgMail.send(formattedMessages);

      logger.info(`${messages.length} emails sent successfully`);

      return {
        success: true,
        count: messages.length,
      };
    } catch (error) {
      logger.error('Bulk email send error:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Send template email
   */
  async sendTemplate(to, templateId, dynamicData = {}, options = {}) {
    if (!this.apiKey) {
      return { success: false, error: 'Email service not configured' };
    }

    try {
      const msg = {
        to,
        from: {
          email: options.fromEmail || this.fromEmail,
          name: options.fromName || this.fromName,
        },
        templateId,
        dynamicTemplateData: dynamicData,
        categories: options.categories || ['entrgo'],
      };

      const result = await sgMail.send(msg);

      logger.info('Template email sent', {
        to,
        templateId,
      });

      metrics.trackNotification('email', templateId, 'sent');

      return {
        success: true,
        messageId: result[0].headers['x-message-id'],
      };
    } catch (error) {
      logger.error('Template email error:', error);
      metrics.trackNotification('email', templateId, 'failed');

      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Send welcome email
   */
  async sendWelcome(user) {
    const html = this.getWelcomeTemplate(user);

    return await this.send(
      user.email,
      '¡Bienvenido a ENTRGO España!',
      html,
      {
        template: 'welcome',
        categories: ['entrgo', 'onboarding'],
      }
    );
  }

  /**
   * Send payment confirmation email
   */
  async sendPaymentConfirmation(user, payment, invoice) {
    const html = this.getPaymentConfirmationTemplate(user, payment, invoice);

    return await this.send(
      user.email,
      'Confirmación de Pago - ENTRGO España',
      html,
      {
        template: 'payment_confirmation',
        categories: ['entrgo', 'payment'],
        attachments: invoice.pdfUrl ? [{
          content: invoice.pdfBase64,
          filename: `invoice_${invoice.id}.pdf`,
          type: 'application/pdf',
          disposition: 'attachment',
        }] : [],
      }
    );
  }

  /**
   * Send password reset email
   */
  async sendPasswordReset(email, resetToken) {
    const resetUrl = `${process.env.FRONTEND_URL}/reset-password?token=${resetToken}`;

    const html = `
      <h2>Restablecer Contraseña</h2>
      <p>Has solicitado restablecer tu contraseña en ENTRGO España.</p>
      <p>Haz clic en el siguiente enlace para crear una nueva contraseña:</p>
      <p><a href="${resetUrl}">Restablecer Contraseña</a></p>
      <p>Este enlace expirará en 1 hora.</p>
      <p>Si no solicitaste este cambio, puedes ignorar este email.</p>
    `;

    return await this.send(
      email,
      'Restablecer Contraseña - ENTRGO España',
      html,
      {
        template: 'password_reset',
      }
    );
  }

  /**
   * Convert HTML to plain text (basic implementation)
   */
  htmlToText(html) {
    return html
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
  }

  /**
   * Get welcome email template
   */
  getWelcomeTemplate(user) {
    return `
      <!DOCTYPE html>
      <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: #0066cc; color: white; padding: 20px; text-align: center; }
          .content { padding: 20px; background: #f9f9f9; }
          .button { display: inline-block; padding: 12px 24px; background: #0066cc; color: white; text-decoration: none; border-radius: 4px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>¡Bienvenido a ENTRGO España!</h1>
          </div>
          <div class="content">
            <p>Hola,</p>
            <p>Gracias por unirte a ENTRGO España, tu plataforma integral para todos tus trámites de inmigración en España.</p>
            <p><strong>Próximos pasos:</strong></p>
            <ul>
              <li>Completa tu perfil</li>
              <li>Sube tus documentos</li>
              <li>Chatea con Carmen, nuestra asistente virtual 24/7</li>
              <li>Reserva tu cita</li>
            </ul>
            <p style="text-align: center; margin: 30px 0;">
              <a href="${process.env.APP_URL}/dashboard" class="button">Ir a Mi Dashboard</a>
            </p>
            <p>¿Necesitas ayuda? Nuestro equipo está aquí para ti en <a href="mailto:${process.env.SUPPORT_EMAIL}">${process.env.SUPPORT_EMAIL}</a></p>
          </div>
        </div>
      </body>
      </html>
    `;
  }

  /**
   * Get payment confirmation template
   */
  getPaymentConfirmationTemplate(user, payment, invoice) {
    const amount = (payment.amount / 100).toFixed(2);

    return `
      <!DOCTYPE html>
      <html>
      <body style="font-family: Arial, sans-serif;">
        <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2>Confirmación de Pago</h2>
          <p>Hola,</p>
          <p>Tu pago ha sido procesado exitosamente.</p>
          <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
            <tr>
              <td style="padding: 10px; border-bottom: 1px solid #ddd;"><strong>Cantidad:</strong></td>
              <td style="padding: 10px; border-bottom: 1px solid #ddd;">${amount} ${payment.currency}</td>
            </tr>
            <tr>
              <td style="padding: 10px; border-bottom: 1px solid #ddd;"><strong>Plan:</strong></td>
              <td style="padding: 10px; border-bottom: 1px solid #ddd;">${payment.tier}</td>
            </tr>
            <tr>
              <td style="padding: 10px; border-bottom: 1px solid #ddd;"><strong>Factura:</strong></td>
              <td style="padding: 10px; border-bottom: 1px solid #ddd;">${invoice.id}</td>
            </tr>
          </table>
          <p>Gracias por confiar en ENTRGO España.</p>
        </div>
      </body>
      </html>
    `;
  }
}

module.exports = EmailClient;
