/**
 * K6 Load/Stress Testing Script
 * Run with: k6 run tests/load/stress-test.js
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

// Custom metrics
const errorRate = new Rate('errors');
const botResponseTime = new Trend('bot_response_time');
const paymentResponseTime = new Trend('payment_response_time');

// Test configuration
export const options = {
  stages: [
    { duration: '2m', target: 100 },   // Warm up to 100 users
    { duration: '5m', target: 500 },   // Ramp up to 500 users
    { duration: '10m', target: 1000 }, // Stay at 1000 users
    { duration: '5m', target: 5000 },  // Spike to 5000 users
    { duration: '10m', target: 5000 }, // Maintain spike
    { duration: '5m', target: 0 },     // Ramp down
  ],
  thresholds: {
    'http_req_duration': ['p(95)<500', 'p(99)<1000'],
    'http_req_failed': ['rate<0.01'],
    'errors': ['rate<0.01'],
    'bot_response_time': ['p(95)<2000'],
    'payment_response_time': ['p(95)<3000'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const API_KEY = __ENV.API_KEY || 'test-api-key';

export default function() {
  const headers = {
    'Content-Type': 'application/json',
    'X-API-Key': API_KEY,
  };

  // Weighted distribution of requests
  const random = Math.random();

  if (random < 0.4) {
    // 40% - Carmen Bot queries
    testBotMessage(headers);
  } else if (random < 0.6) {
    // 20% - Payment processing
    testPaymentCreation(headers);
  } else if (random < 0.8) {
    // 20% - Onboarding progress
    testOnboardingProgress(headers);
  } else {
    // 20% - Health checks
    testHealthCheck();
  }

  // Random pause between 0-3 seconds
  sleep(Math.random() * 3);
}

function testBotMessage(headers) {
  const messages = [
    '¿Qué documentos necesito para mi NIE?',
    'How do I get a TIE?',
    '¿Cuánto cuesta el servicio premium?',
    'I need help with my appointment',
    '¿Dónde puedo sacar cita?',
  ];

  const payload = JSON.stringify({
    eventType: 'bot_message',
    payload: {
      userId: `user_${__VU}_${__ITER}`,
      message: messages[Math.floor(Math.random() * messages.length)],
      channel: 'api',
    },
    idempotencyKey: `bot_${__VU}_${__ITER}_${Date.now()}`,
  });

  const startTime = Date.now();
  const res = http.post(`${BASE_URL}/events`, payload, { headers });
  const duration = Date.now() - startTime;

  botResponseTime.add(duration);

  const success = check(res, {
    'bot response ok': (r) => r.status === 200,
    'bot response time ok': (r) => r.timings.duration < 2000,
    'bot has response': (r) => {
      const body = JSON.parse(r.body);
      return body.result && body.result.response;
    },
  });

  if (!success) {
    errorRate.add(1);
  }
}

function testPaymentCreation(headers) {
  const tiers = ['basic', 'premium', 'enterprise'];

  const payload = JSON.stringify({
    eventType: 'payment',
    payload: {
      action: 'create',
      amount: Math.floor(Math.random() * 50000) + 10000, // 100-500 EUR
      currency: 'EUR',
      metadata: {
        userId: `user_${__VU}_${__ITER}`,
        tier: tiers[Math.floor(Math.random() * tiers.length)],
      },
    },
    idempotencyKey: `payment_${__VU}_${__ITER}_${Date.now()}`,
  });

  const startTime = Date.now();
  const res = http.post(`${BASE_URL}/events`, payload, { headers });
  const duration = Date.now() - startTime;

  paymentResponseTime.add(duration);

  const success = check(res, {
    'payment response ok': (r) => r.status === 200,
    'payment response time ok': (r) => r.timings.duration < 3000,
    'payment has client secret': (r) => {
      const body = JSON.parse(r.body);
      return body.result && body.result.clientSecret;
    },
  });

  if (!success) {
    errorRate.add(1);
  }
}

function testOnboardingProgress(headers) {
  const milestones = [
    'profile_complete',
    'document_upload',
    'appointment',
    'review',
  ];

  const payload = JSON.stringify({
    eventType: 'onboarding_progress',
    payload: {
      userId: `user_${__VU}_${__ITER}`,
      milestone: milestones[Math.floor(Math.random() * milestones.length)],
    },
    idempotencyKey: `onboarding_${__VU}_${__ITER}_${Date.now()}`,
  });

  const res = http.post(`${BASE_URL}/events`, payload, { headers });

  const success = check(res, {
    'onboarding response ok': (r) => r.status === 200,
  });

  if (!success) {
    errorRate.add(1);
  }
}

function testHealthCheck() {
  const res = http.get(`${BASE_URL}/health`);

  const success = check(res, {
    'health check ok': (r) => r.status === 200,
    'health check fast': (r) => r.timings.duration < 100,
  });

  if (!success) {
    errorRate.add(1);
  }
}

// Setup function
export function setup() {
  console.log('Starting load test...');
  console.log(`Base URL: ${BASE_URL}`);
  console.log(`Test duration: ~37 minutes`);
  console.log(`Max concurrent users: 5000`);
}

// Teardown function
export function teardown(data) {
  console.log('Load test completed!');
}
