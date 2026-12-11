import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

export const cacheHitRatio = new Rate('cache_hit_ratio');

export const options = {
  vus: 5,
  duration: '15s',
};

export default function () {
  const url = `http://global_failover_lb/api/news/nocache-${__VU}-${__ITER}`;
  const res = http.get(url);
  const xCache = res.headers['X-Cache'] || res.headers['x-cache'] || '';

  check(res, {
    'status 200 OK': (r) => r.status === 200,
  });

  cacheHitRatio.add(xCache.toUpperCase() === 'HIT');
  sleep(1);
}
