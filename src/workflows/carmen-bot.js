const ClaudeClient = require('../integrations/claude');
const WhatsAppClient = require('../integrations/whatsapp');
const Conversation = require('../database/models/Conversation');
const User = require('../database/models/User');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');
const { detectLanguage } = require('../utils/helpers');

/**
 * Carmen Bot - Conversational AI Assistant
 */
class CarmenBot {
  constructor() {
    this.claude = new ClaudeClient();
    this.whatsapp = new WhatsAppClient();
    this.stateMachine = this.initializeStateMachine();

    logger.info('Carmen Bot initialized');
  }

  /**
   * Initialize state machine for conversation flows
   */
  initializeStateMachine() {
    return {
      INITIAL: 'greeting',
      GREETING: 'identify_intent',
      IDENTIFY_INTENT: 'process_intent',
      PROCESS_INTENT: 'generate_response',
      GENERATE_RESPONSE: 'send_response',
      SEND_RESPONSE: 'await_input',
    };
  }

  /**
   * Process incoming message
   */
  async processMessage(message, channel, userId) {
    const startTime = Date.now();

    try {
      // Detect language
      const language = detectLanguage(message.text);

      // Get or create conversation
      let conversation = await Conversation.findActiveByUser(userId, channel);

      if (!conversation) {
        conversation = await Conversation.create({
          userId,
          channel,
          language,
          context: {},
        });
      }

      // Add user message to conversation
      await Conversation.addMessage(conversation.id, 'user', message.text);

      // Analyze sentiment
      const sentiment = await this.claude.analyzeSentiment(message.text);
      await Conversation.updateSentiment(conversation.id, sentiment);

      // Check if needs escalation
      if (this.shouldEscalate(sentiment, conversation)) {
        return await this.escalateToHuman(conversation, message);
      }

      // Extract intent
      const intent = await this.claude.extractIntent(message.text, language);

      // Get conversation context
      const context = conversation.context || {};
      context.lastIntent = intent;
      context.messageCount = (context.messageCount || 0) + 1;

      // Generate response with Claude
      const response = await this.generateResponse(message.text, context, language, intent);

      // Update conversation context
      await Conversation.updateContext(conversation.id, context);

      // Add assistant message to conversation
      await Conversation.addMessage(
        conversation.id,
        'assistant',
        response.text,
        intent,
        sentiment
      );

      // Send response
      const sendResult = await this.sendResponse(response.text, channel, userId, language);

      // Track metrics
      const duration = (Date.now() - startTime) / 1000;
      metrics.trackBotInteraction(duration, language, intent);

      logger.info('Carmen Bot message processed', {
        userId,
        channel,
        intent,
        sentiment,
        duration,
      });

      return {
        success: true,
        response: response.text,
        intent,
        sentiment,
        language,
      };
    } catch (error) {
      logger.error('Carmen Bot error:', error);
      metrics.trackError('carmen_bot', 'warning');

      // Send error message to user
      const fallbackMessage = this.getFallbackMessage(language || 'es');
      await this.sendResponse(fallbackMessage, channel, userId, language || 'es');

      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Generate response using Claude
   */
  async generateResponse(userMessage, context, language, intent) {
    const systemPrompt = this.buildSystemPrompt(language, intent);
    const contextPrompt = this.buildContextPrompt(context);

    const fullPrompt = `${systemPrompt}\n\n${contextPrompt}\n\nUser: ${userMessage}\n\nAssistant:`;

    try {
      const response = await this.claude.complete(fullPrompt, {
        language,
        intent,
        temperature: 0.7,
        maxTokens: 500,
      });

      return {
        text: response.text,
        model: response.model,
      };
    } catch (error) {
      logger.error('Claude generation error:', error);

      // Fallback to predefined responses
      return {
        text: this.getPredefinedResponse(intent, language),
        model: 'fallback',
      };
    }
  }

  /**
   * Build system prompt for Carmen
   */
  buildSystemPrompt(language, intent) {
    const prompts = {
      es: `Eres Carmen, la asistente virtual de ENTRGO España. Tu rol es ayudar a extranjeros con sus trámites de inmigración en España de manera amigable, profesional y eficiente.

Guías de respuesta:
- Sé concisa pero informativa (máximo 3 párrafos)
- Usa un tono cálido y profesional
- Si no estás segura de algo, recomienda hablar con el equipo humano
- Proporciona pasos claros y accionables
- Incluye links relevantes cuando sea apropiado

Áreas de expertise:
- NIE (Número de Identificación de Extranjero)
- TIE (Tarjeta de Identidad de Extranjero)
- Visados y permisos de residencia
- Empadronamiento
- Seguridad Social
- Cuentas bancarias
- Documentación requerida`,

      en: `You are Carmen, ENTRGO España's virtual assistant. Your role is to help foreigners with their immigration procedures in Spain in a friendly, professional, and efficient manner.

Response guidelines:
- Be concise but informative (maximum 3 paragraphs)
- Use a warm and professional tone
- If unsure about something, recommend speaking with the human team
- Provide clear, actionable steps
- Include relevant links when appropriate

Areas of expertise:
- NIE (Foreign Identity Number)
- TIE (Foreign Identity Card)
- Visas and residence permits
- Registration (Empadronamiento)
- Social Security
- Bank accounts
- Required documentation`,
    };

    return prompts[language] || prompts.es;
  }

  /**
   * Build context prompt from conversation history
   */
  buildContextPrompt(context) {
    let prompt = '';

    if (context.userName) {
      prompt += `User name: ${context.userName}\n`;
    }

    if (context.nationality) {
      prompt += `Nationality: ${context.nationality}\n`;
    }

    if (context.documentType) {
      prompt += `Document type needed: ${context.documentType}\n`;
    }

    if (context.lastIntent) {
      prompt += `Previous topic: ${context.lastIntent}\n`;
    }

    return prompt;
  }

  /**
   * Check if conversation should be escalated to human
   */
  shouldEscalate(sentiment, conversation) {
    // Escalate if very negative sentiment
    if (sentiment < -0.5) {
      return true;
    }

    // Escalate if too many failed attempts
    if (conversation.failed_attempts > 3) {
      return true;
    }

    // Escalate if user explicitly requests
    const context = conversation.context || {};
    if (context.requestedHuman === true) {
      return true;
    }

    return false;
  }

  /**
   * Escalate conversation to human agent
   */
  async escalateToHuman(conversation, message) {
    await Conversation.escalate(conversation.id);

    const escalationMessage = {
      es: 'Entiendo que necesitas ayuda personalizada. Te estoy conectando con un miembro de nuestro equipo humano. Alguien se pondrá en contacto contigo pronto.',
      en: 'I understand you need personalized help. I\'m connecting you with a member of our human team. Someone will contact you soon.',
    };

    const language = conversation.language || 'es';

    logger.info('Conversation escalated to human', {
      conversationId: conversation.id,
      userId: conversation.user_id,
    });

    return {
      success: true,
      escalated: true,
      message: escalationMessage[language],
    };
  }

  /**
   * Send response through appropriate channel
   */
  async sendResponse(text, channel, userId, language) {
    try {
      if (channel === 'whatsapp') {
        const user = await User.findById(userId);
        if (user && user.phone) {
          return await this.whatsapp.sendMessage(user.phone, text);
        }
      }

      // Default: return response for API
      return {
        success: true,
        text,
        channel,
      };
    } catch (error) {
      logger.error('Error sending response:', error);
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Get predefined response for intent
   */
  getPredefinedResponse(intent, language) {
    const responses = {
      es: {
        document_info: 'Para obtener tu NIE necesitarás: pasaporte válido, formulario EX-15 completado, justificante del pago de tasas (aproximadamente 10€), y documentación que justifique tu necesidad del NIE. ¿Necesitas ayuda con alguno de estos documentos?',
        appointment: 'Puedes solicitar cita previa en la web de la Administración o a través de nuestra plataforma. ¿Prefieres que te ayude a programar una cita?',
        payment: 'Aceptamos pagos con tarjeta de crédito/débito y transferencia bancaria. Todos los pagos son seguros y procesados a través de Stripe. ¿Tienes alguna pregunta sobre nuestros planes?',
        status: 'Puedes consultar el estado de tu trámite en tu dashboard o contactando con nuestro equipo. ¿Sobre qué trámite necesitas información?',
        other: 'Entiendo. ¿Podrías darme más detalles sobre lo que necesitas? Estoy aquí para ayudarte.',
      },
      en: {
        document_info: 'To obtain your NIE you will need: valid passport, completed EX-15 form, proof of payment of fees (approximately €10), and documentation justifying your need for the NIE. Do you need help with any of these documents?',
        appointment: 'You can request an appointment on the Administration website or through our platform. Would you like me to help you schedule an appointment?',
        payment: 'We accept payments by credit/debit card and bank transfer. All payments are secure and processed through Stripe. Do you have any questions about our plans?',
        status: 'You can check the status of your procedure in your dashboard or by contacting our team. Which procedure do you need information about?',
        other: 'I understand. Could you give me more details about what you need? I\'m here to help.',
      },
    };

    return responses[language]?.[intent] || responses[language]?.['other'] || responses.es.other;
  }

  /**
   * Get fallback message when service fails
   */
  getFallbackMessage(language) {
    const messages = {
      es: 'Disculpa, estoy experimentando dificultades técnicas. Por favor, intenta nuevamente en unos momentos.',
      en: 'Sorry, I\'m experiencing technical difficulties. Please try again in a few moments.',
    };

    return messages[language] || messages.es;
  }

  /**
   * Handle method for orchestrator
   */
  async handle(payload, context) {
    return await this.processMessage(
      { text: payload.message },
      payload.channel || 'api',
      payload.userId
    );
  }
}

module.exports = CarmenBot;
