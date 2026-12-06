import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const cacheHitRate = new Rate('cache_hit_ratio');

export const options = {
  vus: 5,
  duration: '15s',
};

export default function () {
  // ID unik setiap request agar selalu MISS di Varnish & Redis (langsung ke PostgreSQL)
  const uniqueId = `nocache-${__VU}-${__ITER}`;
  const res = http.get(`http://varnish/api/news/${uniqueId}`);

  const isHit = (res.headers['X-Cache'] || res.headers['x-cache']) === 'HIT';
  cacheHitRate.add(isHit);

  check(res, {
    'status 200 OK': (r) => r.status === 200,
  });

  sleep(1);
}