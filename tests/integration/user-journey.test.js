/**
 * Complete User Journey Integration Test
 * Tests the full flow from user signup to payment
 */

const User = require('../../src/database/models/User');
const CarmenBot = require('../../src/workflows/carmen-bot');
const OnboardingAutomation = require('../../src/workflows/onboarding');
const PaymentProcessor = require('../../src/workflows/payments');

describe('Complete User Journey', () => {
  let userId;
  let user;

  beforeAll(async () => {
    // Setup test environment
    process.env.NODE_ENV = 'test';
  });

  test('1. User Signup', async () => {
    // Create new user
    const userData = {
      email: `test${Date.now()}@example.com`,
      password: 'SecurePassword123!',
      nationality: 'US',
      documentType: 'NIE',
      phone: '+34666777888',
      city: 'Madrid',
      arrivalDate: '2024-01-15',
    };

    user = await User.create(userData);

    expect(user).toBeDefined();
    expect(user.id).toBeDefined();
    expect(user.email).toBe(userData.email);
    expect(user.tier).toBe('free');

    userId = user.id;
  });

  test('2. Start Onboarding', async () => {
    const onboarding = new OnboardingAutomation();
    const result = await onboarding.startOnboarding(userId, {});

    expect(result.success).toBe(true);
    expect(result.sequenceId).toBeDefined();
    expect(result.totalSteps).toBeGreaterThan(0);
  });

  test('3. Carmen Bot Interaction', async () => {
    const carmen = new CarmenBot();

    const response = await carmen.processMessage(
      { text: '¿Qué documentos necesito para mi NIE?' },
      'api',
      userId
    );

    expect(response.success).toBe(true);
    expect(response.response).toBeDefined();
    expect(response.language).toBe('es');
    expect(response.intent).toBeDefined();
  });

  test('4. Track Onboarding Progress', async () => {
    const onboarding = new OnboardingAutomation();

    const result1 = await onboarding.trackProgress(userId, 'profile_complete');
    expect(result1.success).toBe(true);
    expect(result1.percentage).toBeGreaterThan(0);

    const result2 = await onboarding.trackProgress(userId, 'document_upload');
    expect(result2.percentage).toBeGreaterThan(result1.percentage);
  });

  test('5. Process Payment (Mock)', async () => {
    // Note: This would use Stripe test mode in a real scenario
    const payment = {
      userId,
      stripePaymentIntentId: `pi_test_${Date.now()}`,
      amount: 17900, // 179 EUR in cents
      currency: 'EUR',
      status: 'succeeded',
      tier: 'premium',
    };

    const Payment = require('../../src/database/models/Payment');
    const result = await Payment.create(payment);

    expect(result).toBeDefined();
    expect(result.amount).toBe(17900);
    expect(result.status).toBe('succeeded');
  });

  test('6. Verify User Tier Upgrade', async () => {
    // Update user tier
    await User.update(userId, { tier: 'premium' });

    // Verify update
    const updatedUser = await User.findById(userId);
    expect(updatedUser.tier).toBe('premium');
  });

  test('7. Multiple Bot Interactions (Conversation)', async () => {
    const carmen = new CarmenBot();

    // First message
    const response1 = await carmen.processMessage(
      { text: '¿Cuánto cuesta el servicio premium?' },
      'api',
      userId
    );

    expect(response1.success).toBe(true);

    // Follow-up message
    const response2 = await carmen.processMessage(
      { text: '¿Incluye ayuda con la cita?' },
      'api',
      userId
    );

    expect(response2.success).toBe(true);
  });

  test('8. Cleanup Test User', async () => {
    if (userId) {
      await User.delete(userId);
      const deletedUser = await User.findById(userId);
      expect(deletedUser.is_active).toBe(false);
    }
  });
});
