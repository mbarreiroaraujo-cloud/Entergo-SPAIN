const User = require('../database/models/User');
const EmailClient = require('../integrations/email');
const { logger } = require('../utils/logger');
const metrics = require('../utils/metrics');
const { getRegion, calculatePercentage } = require('../utils/helpers');
const db = require('../database/client');

/**
 * Onboarding Automation Workflow
 */
class OnboardingAutomation {
  constructor() {
    this.email = new EmailClient();
    logger.info('Onboarding Automation initialized');
  }

  /**
   * Start onboarding process
   */
  async startOnboarding(userId, userData) {
    try {
      const user = await User.findById(userId);
      if (!user) {
        throw new Error('User not found');
      }

      // Build personalized sequence
      const sequence = this.buildSequence(user.nationality, user.document_type);

      // Initialize progress
      await this.initializeProgress(userId, sequence);

      // Send welcome email
      await this.email.sendWelcome(user);

      // Schedule follow-up emails
      await this.scheduleSequence(userId, sequence);

      // Initialize achievements
      await this.initializeAchievements(userId);

      logger.info('Onboarding started', { userId, sequenceId: sequence.id });

      return {
        success: true,
        sequenceId: sequence.id,
        totalSteps: sequence.steps.length,
      };
    } catch (error) {
      logger.error('Onboarding start error:', error);
      throw error;
    }
  }

  /**
   * Build personalized onboarding sequence
   */
  buildSequence(nationality, documentType) {
    const region = getRegion(nationality);
    const sequences = {
      US: this.getAmericanSequence(),
      UK: this.getBritishSequence(),
      LATAM: this.getLatamSequence(),
      EU: this.getEUSequence(),
      OTHER: this.getDefaultSequence(),
    };

    const baseSequence = sequences[region];
    return this.customizeByDocument(baseSequence, documentType);
  }

  /**
   * Get sequence for American users
   */
  getAmericanSequence() {
    return {
      id: 'US_ONBOARDING',
      name: 'American Citizens Onboarding',
      steps: [
        { id: 'welcome', name: 'Welcome & Introduction', day: 0 },
        { id: 'nie_info', name: 'NIE Information', day: 1 },
        { id: 'document_upload', name: 'Upload Documents', day: 3 },
        { id: 'appointment', name: 'Schedule Appointment', day: 5 },
        { id: 'preparation', name: 'Appointment Preparation', day: 7 },
        { id: 'follow_up', name: 'Post-Appointment Follow-up', day: 14 },
      ],
    };
  }

  /**
   * Get default sequence
   */
  getDefaultSequence() {
    return {
      id: 'DEFAULT_ONBOARDING',
      name: 'Standard Onboarding',
      steps: [
        { id: 'welcome', name: 'Bienvenida', day: 0 },
        { id: 'profile_complete', name: 'Completar Perfil', day: 1 },
        { id: 'document_info', name: 'Información de Documentos', day: 2 },
        { id: 'document_upload', name: 'Subir Documentos', day: 4 },
        { id: 'review', name: 'Revisión de Documentos', day: 7 },
        { id: 'appointment', name: 'Programar Cita', day: 10 },
      ],
    };
  }

  /**
   * Customize sequence by document type
   */
  customizeByDocument(sequence, documentType) {
    // Add document-specific steps
    if (documentType === 'NIE') {
      sequence.steps.push({
        id: 'nie_specific',
        name: 'NIE Specific Requirements',
        day: 2,
      });
    } else if (documentType === 'TIE') {
      sequence.steps.push({
        id: 'tie_specific',
        name: 'TIE Specific Requirements',
        day: 2,
      });
    }

    // Sort by day
    sequence.steps.sort((a, b) => a.day - b.day);

    return sequence;
  }

  /**
   * Initialize onboarding progress in database
   */
  async initializeProgress(userId, sequence) {
    const query = `
      INSERT INTO onboarding_progress (
        user_id, sequence_id, completed_steps, percentage, current_step
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `;

    const result = await db.query(query, [
      userId,
      sequence.id,
      JSON.stringify([]),
      0,
      sequence.steps[0]?.id,
    ], 'insert', 'onboarding_progress');

    return result.rows[0];
  }

  /**
   * Track progress milestone
   */
  async trackProgress(userId, milestone) {
    try {
      // Get current progress
      const query = 'SELECT * FROM onboarding_progress WHERE user_id = $1';
      const result = await db.query(query, [userId], 'select', 'onboarding_progress');
      const progress = result.rows[0];

      if (!progress) {
        throw new Error('Progress not found');
      }

      const completed = JSON.parse(progress.completed_steps || '[]');
      if (!completed.includes(milestone)) {
        completed.push(milestone);
      }

      // Calculate percentage
      const percentage = calculatePercentage(completed.length, 6); // Assuming 6 total steps

      // Update progress
      const updateQuery = `
        UPDATE onboarding_progress
        SET completed_steps = $1, percentage = $2, updated_at = NOW()
        WHERE user_id = $3
        RETURNING *
      `;

      await db.query(updateQuery, [
        JSON.stringify(completed),
        percentage,
        userId,
      ], 'update', 'onboarding_progress');

      // Check achievements
      const achievements = this.checkAchievements({ completed, percentage });
      if (achievements.length > 0) {
        await this.awardAchievements(userId, achievements);
      }

      // Calculate churn score
      const churnScore = await this.calculateChurnScore(userId, { completed, percentage });
      if (churnScore > 0.7) {
        await this.triggerReengagement(userId);
      }

      // Update metrics
      const user = await User.findById(userId);
      metrics.updateOnboardingProgress(userId, user.nationality, percentage);

      logger.info('Progress tracked', { userId, milestone, percentage });

      return { success: true, percentage, completed };
    } catch (error) {
      logger.error('Track progress error:', error);
      throw error;
    }
  }

  /**
   * Check and award achievements
   */
  checkAchievements(progress) {
    const achievements = [];

    if (progress.completed.length >= 3) {
      achievements.push('halfway_hero');
    }

    if (progress.percentage === 100) {
      achievements.push('onboarding_complete');
    }

    if (progress.completed.includes('document_upload')) {
      achievements.push('documents_uploaded');
    }

    return achievements;
  }

  /**
   * Award achievements
   */
  async awardAchievements(userId, achievements) {
    const query = `
      UPDATE onboarding_progress
      SET achievements = achievements || $1::jsonb
      WHERE user_id = $2
    `;

    await db.query(query, [
      JSON.stringify(achievements),
      userId,
    ], 'update', 'onboarding_progress');

    logger.info('Achievements awarded', { userId, achievements });
  }

  /**
   * Calculate churn score
   */
  async calculateChurnScore(userId, progress) {
    const user = await User.findById(userId);
    const daysSinceSignup = Math.floor(
      (Date.now() - new Date(user.created_at).getTime()) / (1000 * 60 * 60 * 24)
    );

    // High churn if no progress after 7 days
    if (daysSinceSignup > 7 && progress.percentage < 20) {
      return 0.9;
    }

    // Medium churn if slow progress
    if (daysSinceSignup > 14 && progress.percentage < 50) {
      return 0.6;
    }

    return 0.2;
  }

  /**
   * Trigger re-engagement campaign
   */
  async triggerReengagement(userId) {
    logger.info('Triggering re-engagement', { userId });

    const user = await User.findById(userId);

    // Send re-engagement email
    await this.email.send(
      user.email,
      '¿Necesitas ayuda con tu proceso?',
      this.getReengagementEmailTemplate(user),
      { template: 'reengagement' }
    );
  }

  /**
   * Get re-engagement email template
   */
  getReengagementEmailTemplate(user) {
    return `
      <h2>Hola ${user.email},</h2>
      <p>Notamos que aún no has completado tu proceso de onboarding en ENTRGO.</p>
      <p>¿Necesitas ayuda? Nuestro equipo está aquí para ti.</p>
      <p><a href="${process.env.APP_URL}/dashboard">Continuar mi proceso</a></p>
    `;
  }

  /**
   * Schedule email sequence
   */
  async scheduleSequence(userId, sequence) {
    // In production, this would integrate with a job scheduler like Bull
    logger.info('Email sequence scheduled', { userId, sequenceId: sequence.id });
  }

  /**
   * Initialize achievements
   */
  async initializeAchievements(userId) {
    // Achievements are stored in onboarding_progress table
    logger.info('Achievements initialized', { userId });
  }

  /**
   * Handle method for orchestrator
   */
  async handle(payload, context) {
    if (context.eventType === 'onboarding_start') {
      return await this.startOnboarding(payload.userId, payload.userData);
    } else if (context.eventType === 'onboarding_progress') {
      return await this.trackProgress(payload.userId, payload.milestone);
    }

    throw new Error('Unknown onboarding event type');
  }

  // Placeholder methods
  getBritishSequence() { return this.getDefaultSequence(); }
  getLatamSequence() { return this.getDefaultSequence(); }
  getEUSequence() { return this.getDefaultSequence(); }
}

module.exports = OnboardingAutomation;
