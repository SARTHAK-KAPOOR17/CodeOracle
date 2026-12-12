// Load test (PRD F4.2): 100 virtual users sending signed pull_request webhooks for 1 minute.
//
//   k6 run -e BASE_URL=http://localhost:4000 -e WEBHOOK_SECRET=... eval/k6/webhooks.js
//   docker run --rm -i --network host -e BASE_URL=... -e WEBHOOK_SECRET=... grafana/k6 run - < eval/k6/webhooks.js
//
// Every request is a valid, HMAC-signed `pull_request.opened` delivery with a new head SHA, so
// each one creates an analysis and queues a job (repository REPO_FULL_NAME, created on first use).
// Every 5th request re-sends the VU's previous delivery: idempotency means it must not create a
// second analysis (check: analyses created == unique deliveries).
// Point it at a test stack only: it creates real analyses and jobs.
import crypto from 'k6/crypto';
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';
const SECRET = __ENV.WEBHOOK_SECRET;
const REPO = __ENV.REPO_FULL_NAME || 'loadtest/shop-api';
const REPO_ID = Number(__ENV.REPO_ID || 900001);
const INSTALLATION_ID = Number(__ENV.INSTALLATION_ID || 900001);
const VUS = Number(__ENV.VUS || 100);
const DURATION = __ENV.DURATION || '1m';

const unique = new Counter('webhooks_unique');
const duplicates = new Counter('webhooks_duplicate');

export const options = {
  scenarios: {
    webhooks: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  if (!SECRET) throw new Error('WEBHOOK_SECRET is required');
  const res = http.get(`${BASE_URL}/api/health`);
  if (res.status !== 200) throw new Error(`API not healthy: ${res.status}`);
}

function hex(bytes) {
  let out = '';
  for (let i = 0; i < bytes; i++) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

function delivery() {
  const prNumber = 1 + Math.floor(Math.random() * 500);
  const body = JSON.stringify({
    action: 'opened',
    number: prNumber,
    pull_request: {
      title: `Load test PR ${prNumber}`,
      html_url: `https://github.com/${REPO}/pull/${prNumber}`,
      user: { login: 'k6' },
      head: { sha: hex(40), ref: `load/${prNumber}`, repo: { id: REPO_ID } },
      base: { sha: hex(40) },
    },
    repository: { id: REPO_ID, full_name: REPO, private: true, default_branch: 'main' },
    installation: { id: INSTALLATION_ID },
  });
  return { id: `k6-${__VU}-${__ITER}-${hex(8)}`, body };
}

let previous = null;

export default function () {
  const resend = previous && __ITER % 5 === 4;
  const d = resend ? previous : delivery();
  const res = http.post(`${BASE_URL}/api/webhooks/github`, d.body, {
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': d.id,
      'x-hub-signature-256': `sha256=${crypto.hmac('sha256', SECRET, d.body, 'hex')}`,
    },
    tags: { kind: resend ? 'duplicate' : 'unique' },
  });
  check(res, { 'accepted (202)': (r) => r.status === 202 });
  (resend ? duplicates : unique).add(1);
  previous = d;
}

export function handleSummary(data) {
  const m = data.metrics;
  const out = {
    finishedAt: new Date().toISOString(),
    vus: VUS,
    duration: DURATION,
    requests: m.http_reqs.values.count,
    rps: Math.round(m.http_reqs.values.rate * 10) / 10,
    failedRate: m.http_req_failed.values.rate,
    latencyMs: {
      avg: m.http_req_duration.values.avg,
      med: m.http_req_duration.values.med,
      p90: m.http_req_duration.values['p(90)'],
      p95: m.http_req_duration.values['p(95)'],
      p99: m.http_req_duration.values['p(99)'],
      max: m.http_req_duration.values.max,
    },
    unique: m.webhooks_unique ? m.webhooks_unique.values.count : 0,
    duplicates: m.webhooks_duplicate ? m.webhooks_duplicate.values.count : 0,
    thresholdsPassed: Object.values(m).every(
      (x) => !x.thresholds || Object.values(x.thresholds).every((t) => t.ok),
    ),
  };
  return {
    stdout: `${JSON.stringify(out, null, 2)}\n`,
    [__ENV.SUMMARY_FILE || 'k6-summary.json']: JSON.stringify(out, null, 2),
  };
}
