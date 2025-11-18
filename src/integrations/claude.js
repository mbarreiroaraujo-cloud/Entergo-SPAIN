const axios = require('axios');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');
const cache = require('../utils/cache');
const { CircuitBreaker } = require('../utils/resilience');

/**
 * Claude AI Integration
 */
class ClaudeClient {
  constructor() {
    this.apiKey = process.env.CLAUDE_API_KEY;
    this.model = process.env.CLAUDE_MODEL || 'claude-3-sonnet-20240229';
    this.baseUrl = 'https://api.anthropic.com/v1';
    this.circuitBreaker = new CircuitBreaker({ serviceName: 'claude' });
  }

  /**
   * Complete a prompt with Claude
   */
  async complete(prompt, options = {}) {
    const startTime = Date.now();

    try {
      // Check cache first for repeated queries
      const cacheKey = `claude:${this.hashPrompt(prompt)}`;
      const cached = await cache.get(cacheKey);

      if (cached && !options.skipCache) {
        logger.info('Claude response from cache');
        return cached;
      }

      // Prepare request
      const requestData = {
        model: options.model || this.model,
        max_tokens: options.maxTokens || parseInt(process.env.CLAUDE_MAX_TOKENS) || 500,
        temperature: options.temperature || parseFloat(process.env.CLAUDE_TEMPERATURE) || 0.7,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      };

      // Execute with circuit breaker
      const response = await this.circuitBreaker.execute(async () => {
        return await axios.post(`${this.baseUrl}/messages`, requestData, {
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': this.apiKey,
            'anthropic-version': '2023-06-01',
          },
          timeout: 30000,
        });
      });

      const result = {
        text: response.data.content[0].text,
        model: response.data.model,
        usage: response.data.usage,
      };

      // Cache the result
      await cache.set(cacheKey, result, 3600); // 1 hour TTL

      // Track metrics
      const duration = (Date.now() - startTime) / 1000;
      metrics.trackBotInteraction(duration, options.language || 'es', options.intent || 'unknown');

      logger.info('Claude API call successful', {
        duration,
        tokens: result.usage.output_tokens,
      });

      return result;
    } catch (error) {
      logger.error('Claude API error:', error);
      metrics.trackError('claude_api', 'warning');

      // Return fallback response
      return {
        text: this.getFallbackResponse(options.language || 'es'),
        model: 'fallback',
        usage: { output_tokens: 0 },
      };
    }
  }

  /**
   * Stream completion (for real-time responses)
   */
  async stream(prompt, onChunk, options = {}) {
    try {
      const requestData = {
        model: options.model || this.model,
        max_tokens: options.maxTokens || 500,
        temperature: options.temperature || 0.7,
        messages: [{ role: 'user', content: prompt }],
        stream: true,
      };

      const response = await axios.post(`${this.baseUrl}/messages`, requestData, {
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        responseType: 'stream',
        timeout: 60000,
      });

      let fullText = '';

      response.data.on('data', (chunk) => {
        const lines = chunk.toString().split('\n').filter((line) => line.trim());

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6);
            if (data === '[DONE]') return;

            try {
              const parsed = JSON.parse(data);
              if (parsed.delta?.text) {
                fullText += parsed.delta.text;
                onChunk(parsed.delta.text);
              }
            } catch (e) {
              // Ignore parsing errors
            }
          }
        }
      });

      return new Promise((resolve, reject) => {
        response.data.on('end', () => resolve({ text: fullText }));
        response.data.on('error', reject);
      });
    } catch (error) {
      logger.error('Claude streaming error:', error);
      throw error;
    }
  }

  /**
   * Hash prompt for caching
   */
  hashPrompt(prompt) {
    const crypto = require('crypto');
    return crypto.createHash('md5').update(prompt).digest('hex');
  }

  /**
   * Get fallback response when API fails
   */
  getFallbackResponse(language) {
    const fallbacks = {
      es: 'Lo siento, estoy experimentando dificultades técnicas. Por favor, intenta de nuevo en unos momentos o contacta con nuestro equipo de soporte en support@entrgo.es',
      en: 'Sorry, I\'m experiencing technical difficulties. Please try again in a few moments or contact our support team at support@entrgo.es',
      fr: 'Désolé, je rencontre des difficultés techniques. Veuillez réessayer dans quelques instants ou contacter notre équipe d\'assistance à support@entrgo.es',
    };

    return fallbacks[language] || fallbacks.es;
  }

  /**
   * Analyze sentiment of text
   */
  async analyzeSentiment(text) {
    const prompt = `Analyze the sentiment of the following text and respond with ONLY a number between -1 (very negative) and 1 (very positive):

Text: "${text}"

Sentiment score:`;

    try {
      const result = await this.complete(prompt, {
        maxTokens: 10,
        temperature: 0.3,
        skipCache: true,
      });

      const score = parseFloat(result.text.trim());
      return isNaN(score) ? 0 : Math.max(-1, Math.min(1, score));
    } catch (error) {
      logger.error('Sentiment analysis error:', error);
      return 0;
    }
  }

  /**
   * Extract intent from user message
   */
  async extractIntent(text, language = 'es') {
    const prompt = `Extract the main intent from this user message and respond with ONE word only (document_info, appointment, payment, status, other):

Message: "${text}"

Intent:`;

    try {
      const result = await this.complete(prompt, {
        maxTokens: 20,
        temperature: 0.3,
      });

      return result.text.trim().toLowerCase();
    } catch (error) {
      logger.error('Intent extraction error:', error);
      return 'other';
    }
  }
}

module.exports = ClaudeClient;
