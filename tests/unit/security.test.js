const {
  sanitizeInput,
  sanitizeObject,
  hashAPIKey,
  encrypt,
  decrypt,
} = require('../../src/utils/security');

describe('Security Utils', () => {
  describe('Input Sanitization', () => {
    test('should remove script tags', () => {
      const input = '<script>alert("xss")</script>';
      const sanitized = sanitizeInput(input);
      expect(sanitized).not.toContain('<script>');
    });

    test('should remove iframe tags', () => {
      const input = '<iframe src="evil.com"></iframe>';
      const sanitized = sanitizeInput(input);
      expect(sanitized).not.toContain('<iframe>');
    });

    test('should remove javascript: protocol', () => {
      const input = 'javascript:alert(1)';
      const sanitized = sanitizeInput(input);
      expect(sanitized).not.toContain('javascript:');
    });

    test('should detect SQL injection attempts', () => {
      const input = "' OR '1'='1";
      const sanitized = sanitizeInput(input);
      expect(sanitized).toBe('');
    });

    test('should detect command injection', () => {
      const input = '`rm -rf /`';
      const sanitized = sanitizeInput(input);
      expect(sanitized).toBe('');
    });

    test('should preserve safe input', () => {
      const input = 'Hello, this is a safe message!';
      const sanitized = sanitizeInput(input);
      expect(sanitized).toBe(input);
    });

    test('should sanitize nested objects', () => {
      const obj = {
        name: 'John',
        email: '<script>alert(1)</script>',
        nested: {
          value: "'; DROP TABLE users; --",
        },
      };

      const sanitized = sanitizeObject(obj);
      expect(sanitized.email).not.toContain('<script>');
      expect(sanitized.nested.value).toBe('');
    });
  });

  describe('API Key Hashing', () => {
    test('should hash API key consistently', () => {
      const apiKey = 'test-api-key-123';
      const hash1 = hashAPIKey(apiKey);
      const hash2 = hashAPIKey(apiKey);
      expect(hash1).toBe(hash2);
    });

    test('should produce different hashes for different keys', () => {
      const hash1 = hashAPIKey('key1');
      const hash2 = hashAPIKey('key2');
      expect(hash1).not.toBe(hash2);
    });

    test('should produce hex string', () => {
      const hash = hashAPIKey('test-key');
      expect(hash).toMatch(/^[0-9a-f]+$/);
    });
  });

  describe('Encryption/Decryption', () => {
    test('should encrypt and decrypt data correctly', () => {
      const original = 'sensitive data';
      const encrypted = encrypt(original);
      const decrypted = decrypt(encrypted);
      expect(decrypted).toBe(original);
    });

    test('should produce different encrypted values each time', () => {
      const data = 'test data';
      const encrypted1 = encrypt(data);
      const encrypted2 = encrypt(data);
      expect(encrypted1).not.toBe(encrypted2);
    });

    test('should handle special characters', () => {
      const original = 'Special chars: áéíóú ñ ¿? ¡!';
      const encrypted = encrypt(original);
      const decrypted = decrypt(encrypted);
      expect(decrypted).toBe(original);
    });
  });
});
