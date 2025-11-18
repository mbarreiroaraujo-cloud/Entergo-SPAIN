const CentralOrchestrator = require('../../src/workflows/orchestrator');
const EventLog = require('../../src/database/models/EventLog');

describe('Central Orchestrator', () => {
  let orchestrator;

  beforeAll(() => {
    // Mock environment variables
    process.env.PORT = '3001';
    process.env.DATABASE_URL = 'postgresql://test@localhost/test';
    process.env.REDIS_URL = 'redis://localhost:6379';
  });

  beforeEach(() => {
    orchestrator = new CentralOrchestrator();
  });

  afterEach(async () => {
    if (orchestrator.server) {
      await new Promise((resolve) => orchestrator.server.close(resolve));
    }
  });

  describe('Event Handling', () => {
    test('should calculate correct priority for payment events', () => {
      const priority = orchestrator.calculatePriority('payment', {});
      expect(priority).toBe('P0');
    });

    test('should calculate correct priority for bot messages', () => {
      const priority = orchestrator.calculatePriority('bot_message', {});
      expect(priority).toBe('P1');
    });

    test('should handle urgent flag in payload', () => {
      const priority = orchestrator.calculatePriority('notification', { urgent: true });
      expect(priority).toBe('P0');
    });

    test('should default to P2 for unknown event types', () => {
      const priority = orchestrator.calculatePriority('unknown_type', {});
      expect(priority).toBe('P2');
    });
  });

  describe('Input Sanitization', () => {
    const dangerousInputs = [
      { name: 'SQL injection', input: "'; DROP TABLE users; --" },
      { name: 'XSS attempt', input: '<script>alert("xss")</script>' },
      { name: 'Command injection', input: '`rm -rf /`' },
      { name: 'Path traversal', input: '../../etc/passwd' },
    ];

    dangerousInputs.forEach(({ name, input }) => {
      test(`should sanitize ${name}`, () => {
        const { sanitizeInput } = require('../../src/utils/security');
        const sanitized = sanitizeInput(input);
        expect(sanitized).not.toContain(input);
      });
    });
  });

  describe('Health Check', () => {
    test('should return healthy status', (done) => {
      const server = orchestrator.start(3002);

      setTimeout(async () => {
        const response = await fetch('http://localhost:3002/health');
        const data = await response.json();

        expect(response.status).toBe(200);
        expect(data.status).toBe('healthy');
        expect(data).toHaveProperty('timestamp');
        expect(data).toHaveProperty('uptime');

        server.close(done);
      }, 1000);
    });
  });

  describe('Error Handling', () => {
    test('should handle invalid event type', async () => {
      try {
        await orchestrator.handleEvent('invalid_type', {}, {});
      } catch (error) {
        expect(error.message).toContain('No handler registered');
      }
    });

    test('should return 404 for unknown routes', (done) => {
      const server = orchestrator.start(3003);

      setTimeout(async () => {
        const response = await fetch('http://localhost:3003/unknown');
        const data = await response.json();

        expect(response.status).toBe(404);
        expect(data.error).toBe('Not found');

        server.close(done);
      }, 1000);
    });
  });
});
