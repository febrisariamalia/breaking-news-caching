import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

export const cacheHitRatio = new Rate('cache_hit_ratio');
const THINK_TIME = Number(__ENV.THINK_TIME || 2);
const TARGET_URL = 'http://global_failover_lb/api/news/1';

export const options = {
  stages: [
    { duration: '30s', target: 10 },
    { duration: '30s', target: 100 },
    { duration: '45s', target: 500 },
    { duration: '45s', target: 1000 },
    { duration: '20s', target: 1000 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    cache_hit_ratio: ['rate>0.90'],
    http_req_duration: ['p(95)<200'],
    http_req_failed: ['rate<0.01'],
  },
};

// Warm-up 4x agar kedua node Varnish (p_varnish_1 & p_varnish_2) sudah terisi cache
export function setup() {
  for (let i = 0; i < 4; i++) {
    http.get(TARGET_URL);
  }
}

export default function () {
  const res = http.get(TARGET_URL);
  const xCache = res.headers['X-Cache'] || res.headers['x-cache'] || '';

  check(res, {
    'status 200 OK': (r) => r.status === 200,
  });

  cacheHitRatio.add(xCache.toUpperCase() === 'HIT');
  sleep(THINK_TIME);
}
