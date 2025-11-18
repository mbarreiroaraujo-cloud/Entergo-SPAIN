const {
  isValidEmail,
  isValidPhone,
  calculatePercentage,
  getRegion,
  detectLanguage,
  formatCurrency,
  calculateChurnScore,
} = require('../../src/utils/helpers');

describe('Helper Functions', () => {
  describe('Email Validation', () => {
    test('should validate correct emails', () => {
      expect(isValidEmail('test@example.com')).toBe(true);
      expect(isValidEmail('user.name@domain.co.uk')).toBe(true);
    });

    test('should reject invalid emails', () => {
      expect(isValidEmail('invalid')).toBe(false);
      expect(isValidEmail('test@')).toBe(false);
      expect(isValidEmail('@example.com')).toBe(false);
    });
  });

  describe('Phone Validation', () => {
    test('should validate correct international phone numbers', () => {
      expect(isValidPhone('+34666777888')).toBe(true);
      expect(isValidPhone('+1234567890')).toBe(true);
    });

    test('should reject invalid phone numbers', () => {
      expect(isValidPhone('666777888')).toBe(false);
      expect(isValidPhone('+0123456789')).toBe(false);
    });
  });

  describe('Percentage Calculation', () => {
    test('should calculate correct percentage', () => {
      expect(calculatePercentage(5, 10)).toBe(50);
      expect(calculatePercentage(3, 6)).toBe(50);
      expect(calculatePercentage(1, 4)).toBe(25);
    });

    test('should handle zero total', () => {
      expect(calculatePercentage(5, 0)).toBe(0);
    });

    test('should round to nearest integer', () => {
      expect(calculatePercentage(1, 3)).toBe(33);
    });
  });

  describe('Region Detection', () => {
    test('should detect US region', () => {
      expect(getRegion('US')).toBe('US');
      expect(getRegion('CA')).toBe('US');
    });

    test('should detect UK region', () => {
      expect(getRegion('GB')).toBe('UK');
      expect(getRegion('IE')).toBe('UK');
    });

    test('should detect EU region', () => {
      expect(getRegion('ES')).toBe('EU');
      expect(getRegion('FR')).toBe('EU');
      expect(getRegion('DE')).toBe('EU');
    });

    test('should detect LATAM region', () => {
      expect(getRegion('AR')).toBe('LATAM');
      expect(getRegion('MX')).toBe('LATAM');
      expect(getRegion('BR')).toBe('LATAM');
    });

    test('should default to OTHER for unknown countries', () => {
      expect(getRegion('ZZ')).toBe('OTHER');
    });
  });

  describe('Language Detection', () => {
    test('should detect Spanish', () => {
      const text = 'Hola, ¿cómo estás? Necesito ayuda con mi NIE.';
      expect(detectLanguage(text)).toBe('es');
    });

    test('should detect English', () => {
      const text = 'Hello, how are you? I need help with my documents.';
      expect(detectLanguage(text)).toBe('en');
    });

    test('should detect French', () => {
      const text = 'Bonjour, je suis un étudiant et je veux un visa.';
      expect(detectLanguage(text)).toBe('fr');
    });

    test('should default to Spanish for unknown', () => {
      const text = 'xyz abc 123';
      expect(detectLanguage(text)).toBe('es');
    });
  });

  describe('Currency Formatting', () => {
    test('should format EUR correctly', () => {
      const formatted = formatCurrency(17900, 'EUR');
      expect(formatted).toContain('179');
      expect(formatted).toContain('€');
    });

    test('should handle zero amount', () => {
      const formatted = formatCurrency(0, 'EUR');
      expect(formatted).toContain('0');
    });
  });

  describe('Churn Score Calculation', () => {
    test('should return high churn for inactive new users', () => {
      const lastActivity = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000); // 5 days ago
      const signupDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000); // 5 days ago
      const score = calculateChurnScore(lastActivity, signupDate, 7);
      expect(score).toBeGreaterThan(0.5);
    });

    test('should return low churn for active users', () => {
      const lastActivity = new Date(); // Now
      const signupDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); // 30 days ago
      const score = calculateChurnScore(lastActivity, signupDate, 7);
      expect(score).toBeLessThan(0.3);
    });

    test('should return medium churn for moderately inactive users', () => {
      const lastActivity = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000); // 10 days ago
      const signupDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); // 30 days ago
      const score = calculateChurnScore(lastActivity, signupDate, 7);
      expect(score).toBeGreaterThan(0.4);
      expect(score).toBeLessThan(0.8);
    });
  });
});
