import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

// Metrik khusus untuk mengukur rasio Cache HIT (> 90%)
const cacheHitRate = new Rate('cache_hit_ratio');

export const options = {
  // Total durasi tepat 3 menit (180 detik) sesuai ketentuan dosen
  stages: [
    { duration: '30s', target: 10 },
    { duration: '30s', target: 100 },
    { duration: '45s', target: 500 },
    { duration: '45s', target: 1000 },
    { duration: '20s', target: 1000 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<200'],   // Target SLA: P95 < 200ms
    http_req_failed: ['rate<0.01'],     // Target SLA: Error < 1%
    cache_hit_ratio: ['rate>0.90'],     // Target Kelompok 5: Cache Hit > 90%
  },
};

export default function () {
  // 1000 VU mengakses artikel Breaking News yang sama
  const res = http.get('http://varnish/api/news/1');

  const isHit = (res.headers['X-Cache'] || res.headers['x-cache']) === 'HIT';
  cacheHitRate.add(isHit);

  check(res, {
    'status 200 OK': (r) => r.status === 200,
    'latency < 200ms': (r) => r.timings.duration < 200,
  });

  sleep(3.5);
}