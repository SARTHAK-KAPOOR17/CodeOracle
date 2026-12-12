import { LEGAL_VERSION } from '@faultline/shared/privacy';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { memoryRateStore } from '@faultline/shared/rateLimit';
import { createApiMetrics, startMetricsServer } from '../src/metrics.js';
import { SESSION_COOKIE, signSession } from '../src/lib/session.js';
import { signWebhookBody } from '../src/lib/webhookSignature.js';
import { buildTestApp } from './helpers.js';

const SECRET = 'whsec_test_0123456789abcdef';

function webhook(app, event, payload, { secret = SECRET } = {}) {
  const body = JSON.stringify(payload);
  return request(app)
    .post('/api/webhooks/github')
    .set('content-type', 'application/json')
    .set('x-github-event', event)
    .set('x-github-delivery', 'd-1')
    .set('x-hub-signature-256', signWebhookBody(secret, Buffer.from(body)))
    .send(body);
}

/** Sum of a metric's samples whose labels include all of `labels` (parsed from the text format). */
async function value(metrics, name, labels) {
  const text = await metrics.registry.metrics();
  let sum = 0;
  for (const line of text.split('\n')) {
    const m = line.match(/^(\w+)\{(.*)\} (\S+)$/);
    if (!m || m[1] !== name) continue;
    const got = Object.fromEntries([...m[2].matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    if (Object.entries(labels).every(([k, want]) => got[k] === want)) sum += Number(m[3]);
  }
  return sum;
}

let server;
afterEach(() => server?.close());

describe('api metrics', () => {
  it('labels HTTP durations with the route pattern, never the raw URL', async () => {
    const metrics = createApiMetrics();
    // A user who accepted the current terms, without Mongo.
    const users = { findById: async (id) => ({ _id: id, termsVersion: LEGAL_VERSION }) };
    const app = buildTestApp({}, { metrics, rateLimitStore: memoryRateStore(), users });
    await request(app).get('/api/health');
    // Signed in, with a malformed id: the route matches and rejects it before touching Mongo.
    const token = await signSession('64b7f0c2a1b2c3d4e5f60718', 'x'.repeat(32), { mfa: true });
    await request(app)
      .get('/api/analyses/not-an-id?secret=x')
      .set('cookie', `${SESSION_COOKIE}=${token}`);
    await request(app).get('/api/nope/123');

    const text = await metrics.registry.metrics();
    expect(text).toContain('route="/health",method="GET",code="200"');
    // Same label whether the handler answered or threw (here a 400).
    expect(text).toContain('route="/analyses/:id",method="GET",code="400"');
    expect(text).toContain('route="unmatched"');
    expect(text).not.toContain('not-an-id');
    expect(text).not.toContain('secret=x');
  });

  it('counts webhooks by event and outcome', async () => {
    const metrics = createApiMetrics();
    const app = buildTestApp(
      { GITHUB_WEBHOOK_SECRET: SECRET },
      { metrics, rateLimitStore: memoryRateStore(), queues: {} },
    );
    await webhook(app, 'ping', { zen: 'hi' });
    // Malformed payload: the handler throws, GitHub sees a failed delivery, the metric says error.
    await webhook(app, 'pull_request', { action: 'opened' });
    await webhook(app, 'pull_request', { action: 'opened' }, { secret: 'wrong-secret-value-123' });

    expect(
      await value(metrics, 'faultline_webhooks_total', { event: 'ping', status: 'ignored' }),
    ).toBe(1);
    expect(
      await value(metrics, 'faultline_webhooks_total', {
        event: 'pull_request',
        status: 'error',
      }),
    ).toBe(1);
    expect(await value(metrics, 'faultline_webhooks_total', { status: 'invalid_signature' })).toBe(
      1,
    );
  });

  it('serves only GET /metrics on its own port', async () => {
    const metrics = createApiMetrics();
    server = startMetricsServer(metrics.registry, 0, null);
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    const res = await fetch(`${base}/metrics`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('faultline_webhooks_total');
    expect((await fetch(`${base}/api/health`)).status).toBe(404);
    expect((await fetch(`${base}/metrics`, { method: 'POST' })).status).toBe(404);
  });

  it('is not reachable on the public API', async () => {
    const app = buildTestApp(
      {},
      { metrics: createApiMetrics(), rateLimitStore: memoryRateStore() },
    );
    expect((await request(app).get('/metrics')).status).toBe(404);
    expect((await request(app).get('/api/metrics')).status).toBe(404);
  });
});
