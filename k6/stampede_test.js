import http from 'k6/http';
import { Counter } from 'k6/metrics';

export const status200 = new Counter('http_status_200_ok');
export const status429 = new Counter('http_status_429_rate_limited');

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
  const url = `http://global_failover_lb/api/protected/news/stampede-${__VU}-${__ITER}`;
  const res = http.get(url);

  if (res.status === 200) {
    status200.add(1);
  } else if (res.status === 429) {
    status429.add(1);
  }
}
