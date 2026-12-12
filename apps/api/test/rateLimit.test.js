import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { memoryRateStore, rateLimit, redisRateStore } from '../src/lib/rateLimit.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { buildTestApp } from './helpers.js';

function appWith(limiter) {
  const app = express();
  app.get('/x', limiter, (_req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  return app;
}

describe('rate limiter', () => {
  it('allows `limit` requests per window, then 429 with Retry-After', async () => {
    const app = appWith(
      rateLimit({ store: memoryRateStore(), name: 't', limit: 2, windowSec: 60 }),
    );
    const a = await request(app).get('/x');
    expect(a.status).toBe(200);
    expect(a.headers['ratelimit-remaining']).toBe('1');
    expect((await request(app).get('/x')).status).toBe(200);
    const blocked = await request(app).get('/x');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Too many requests/);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('starts a new window after it expires', async () => {
    let t = 0;
    const store = memoryRateStore(() => t);
    expect((await store.hit('k', 10)).count).toBe(1);
    expect((await store.hit('k', 10)).count).toBe(2);
    t = 10_001;
    expect(await store.hit('k', 10)).toEqual({ count: 1, resetSec: 10 });
  });

  it('fails open when the store is down and is a no-op without a store', async () => {
    const broken = { hit: vi.fn(async () => Promise.reject(new Error('redis down'))) };
    const app = appWith(rateLimit({ store: broken, name: 't', limit: 0, windowSec: 60 }));
    expect((await request(app).get('/x')).status).toBe(200);
    const none = appWith(rateLimit({ store: null, name: 't', limit: 0, windowSec: 60 }));
    expect((await request(none).get('/x')).status).toBe(200);
  });

  it('uses one atomic Redis script per hit with a namespaced key', async () => {
    const redis = { eval: vi.fn(async () => [3, 42]) };
    const store = redisRateStore(redis);
    expect(await store.hit('rerun:u1', 3600)).toEqual({ count: 3, resetSec: 42 });
    const [script, numKeys, key, windowSec] = redis.eval.mock.calls[0];
    expect(script).toContain("redis.call('INCR'");
    expect(script).toContain("redis.call('EXPIRE'");
    expect([numKeys, key, windowSec]).toEqual([1, 'faultline:ratelimit:rerun:u1', 3600]);
  });

  it('gives up after the timeout instead of hanging while Redis is down', async () => {
    const never = () => new Promise(() => {});
    const store = redisRateStore({ eval: never, get: never }, { timeoutMs: 20 });
    await expect(store.hit('k', 60)).rejects.toThrow('timed out');
    await expect(store.peek('k')).rejects.toThrow('timed out');
    // ...so the API limiter fails open quickly.
    const app = appWith(rateLimit({ store, name: 't', limit: 1, windowSec: 60 }));
    const started = Date.now();
    expect((await request(app).get('/x')).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('peeks at a counter without spending a hit', async () => {
    const redis = { get: vi.fn(async (k) => (k.endsWith(':seen') ? '7' : null)) };
    const store = redisRateStore(redis);
    expect(await store.peek('seen')).toBe(7);
    expect(await store.peek('new')).toBe(0);
    expect(redis.get).toHaveBeenCalledWith('faultline:ratelimit:seen');

    let t = 0;
    const mem = memoryRateStore(() => t);
    await mem.hit('k', 10);
    await mem.hit('k', 10);
    expect(await mem.peek('k')).toBe(2);
    t = 11_000;
    expect(await mem.peek('k')).toBe(0);
  });

  it('limits the login routes per IP but never the health check', async () => {
    const app = buildTestApp(
      { GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret' },
      { rateLimitStore: memoryRateStore() },
    );
    const statuses = [];
    for (let i = 0; i < 31; i += 1)
      statuses.push((await request(app).get('/api/auth/github')).status);
    expect(statuses.slice(0, 30).every((s) => s === 302)).toBe(true);
    expect(statuses[30]).toBe(429);
    for (let i = 0; i < 5; i += 1) expect((await request(app).get('/api/health')).status).toBe(200);
  });
});
