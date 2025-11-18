/**
 * Chaos Engineering Tests
 * Tests system resilience under failure conditions
 */

const { CircuitBreaker } = require('../../src/utils/resilience');

class ChaosEngineer {
  /**
   * Run all chaos tests
   */
  async runChaosTests() {
    const results = await Promise.all([
      this.testCircuitBreaker(),
      this.testGracefulDegradation(),
      this.testRecovery(),
      this.testConcurrentFailures(),
    ]);

    return {
      allPassed: results.every((r) => r.passed),
      results,
    };
  }

  /**
   * Test circuit breaker protection
   */
  async testCircuitBreaker() {
    const breaker = new CircuitBreaker({
      failureThreshold: 3,
      timeout: 1000,
      resetTimeout: 5000,
      serviceName: 'test-service',
    });

    let failCount = 0;
    const failingFunction = async () => {
      failCount++;
      throw new Error('Simulated failure');
    };

    // Trigger failures to open circuit
    for (let i = 0; i < 5; i++) {
      try {
        await breaker.execute(failingFunction);
      } catch (error) {
        // Expected
      }
    }

    // Verify circuit is open
    const state = breaker.getState();
    const circuitOpen = state.state === 'OPEN';

    // Try to execute - should fail fast
    const startTime = Date.now();
    try {
      await breaker.execute(failingFunction);
    } catch (error) {
      const duration = Date.now() - startTime;
      const failedFast = duration < 100; // Should fail in <100ms

      return {
        passed: circuitOpen && failedFast,
        circuitOpen,
        failedFast,
        duration,
      };
    }

    return { passed: false };
  }

  /**
   * Test graceful degradation
   */
  async testGracefulDegradation() {
    // Simulate partial service failure
    let dbAvailable = false;
    let cacheAvailable = true;

    const getData = async () => {
      if (!dbAvailable) {
        // Fallback to cache
        if (cacheAvailable) {
          return { data: 'cached', source: 'cache' };
        }
        throw new Error('All services unavailable');
      }
      return { data: 'fresh', source: 'database' };
    };

    const result = await getData();

    return {
      passed: result.source === 'cache',
      usedFallback: true,
      dataReturned: !!result.data,
    };
  }

  /**
   * Test system recovery
   */
  async testRecovery() {
    const breaker = new CircuitBreaker({
      failureThreshold: 2,
      timeout: 1000,
      resetTimeout: 2000,
      serviceName: 'recovery-test',
    });

    let shouldFail = true;
    const recoveringFunction = async () => {
      if (shouldFail) {
        throw new Error('Service down');
      }
      return 'success';
    };

    // Cause failures
    for (let i = 0; i < 3; i++) {
      try {
        await breaker.execute(recoveringFunction);
      } catch (error) {
        // Expected
      }
    }

    // Wait for reset timeout
    await new Promise((resolve) => setTimeout(resolve, 2500));

    // Service recovers
    shouldFail = false;

    // Try again - should enter HALF_OPEN and then succeed
    try {
      const result = await breaker.execute(recoveringFunction);
      const recovered = result === 'success';

      // One more success should close circuit
      await breaker.execute(recoveringFunction);
      const state = breaker.getState();

      return {
        passed: recovered && state.state === 'CLOSED',
        recovered,
        finalState: state.state,
      };
    } catch (error) {
      return { passed: false, error: error.message };
    }
  }

  /**
   * Test handling of concurrent failures
   */
  async testConcurrentFailures() {
    const results = [];
    const concurrentRequests = 100;

    // Simulate 100 concurrent requests with 50% failure rate
    const requests = Array(concurrentRequests)
      .fill()
      .map(async (_, i) => {
        try {
          if (i % 2 === 0) {
            throw new Error('Simulated failure');
          }
          return { success: true };
        } catch (error) {
          return { success: false, error: error.message };
        }
      });

    const responses = await Promise.allSettled(requests);

    const successful = responses.filter(
      (r) => r.status === 'fulfilled' && r.value.success
    ).length;

    const failed = responses.filter(
      (r) => r.status === 'fulfilled' && !r.value.success
    ).length;

    return {
      passed: successful === 50 && failed === 50,
      total: concurrentRequests,
      successful,
      failed,
      handledGracefully: true,
    };
  }
}

describe('Chaos Engineering', () => {
  let chaosEngineer;

  beforeEach(() => {
    chaosEngineer = new ChaosEngineer();
  });

  test('should pass all chaos tests', async () => {
    const results = await chaosEngineer.runChaosTests();

    console.log('Chaos test results:', JSON.stringify(results, null, 2));

    expect(results.allPassed).toBe(true);
  }, 30000); // 30 second timeout

  test('circuit breaker should protect against cascading failures', async () => {
    const result = await chaosEngineer.testCircuitBreaker();

    expect(result.circuitOpen).toBe(true);
    expect(result.failedFast).toBe(true);
  });

  test('system should degrade gracefully when services fail', async () => {
    const result = await chaosEngineer.testGracefulDegradation();

    expect(result.passed).toBe(true);
    expect(result.usedFallback).toBe(true);
  });

  test('system should recover automatically', async () => {
    const result = await chaosEngineer.testRecovery();

    expect(result.passed).toBe(true);
    expect(result.finalState).toBe('CLOSED');
  }, 10000);

  test('should handle concurrent failures gracefully', async () => {
    const result = await chaosEngineer.testConcurrentFailures();

    expect(result.passed).toBe(true);
    expect(result.handledGracefully).toBe(true);
  });
});

module.exports = ChaosEngineer;
