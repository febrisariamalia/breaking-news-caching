import http from 'k6/http';
import { sleep } from 'k6';

export const options = {
  stages: [
    { duration: '10s', target: 25 },
    { duration: '40s', target: 40 },
    { duration: '5s', target: 0 },
  ],
};

export default function () {
  http.get('http://global_failover_lb/api/news/1?stress=1');
  sleep(0.1);
}