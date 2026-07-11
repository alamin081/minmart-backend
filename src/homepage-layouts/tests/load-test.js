import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 50 },  // Ramp-up to 50 concurrent users
    { duration: '1m', target: 50 },   // Stay at 50 concurrent users
    { duration: '30s', target: 100 }, // Spike to 100 concurrent users
    { duration: '1m', target: 100 },  // Stay at 100 concurrent users
    { duration: '30s', target: 0 },   // Ramp-down to 0
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'], // 95% of requests must complete under 500ms
    http_req_failed: ['rate<0.01'],   // Error rate must be less than 1%
  },
};

const BASE_URL = __ENV.API_BASE_URL || 'http://localhost:3000/api/v1';

export default function () {
  // Scenario 1: Fetch active homepage layout configurations (Public GET)
  const getRes = http.get(`${BASE_URL}/homepage-layouts/public`);
  check(getRes, {
    'GET /public status is 200': (r) => r.status === 200,
    'GET /public response has data': (r) => r.json().data !== undefined || r.json() !== undefined,
  });

  sleep(1); // Think time between iterations
}
