import http from 'k6/http';
import { Counter } from 'k6/metrics';

const ok200 = new Counter('http_status_200_ok');
const limited429 = new Counter('http_status_429_rate_limited');
const crash5xx = new Counter('http_status_5xx_server_crash');

export const options = {
  scenarios: {
    cache_stampede_burst: {
      executor: 'shared-iterations',
      vus: 50,
      iterations: 100,
      maxDuration: '30s',
    },
  },
};

export default function () {
  // URL unik per VU & iterasi agar seluruh 100 request menjadi MISS dan menembus ke Nginx
  const id = `${__VU}-${__ITER}`;
  const res = http.get(`http://varnish/api/news/dr-${id}`);

  if (res.status === 200) ok200.add(1);
  else if (res.status === 429) limited429.add(1);
  else if (res.status >= 500) crash5xx.add(1);
}