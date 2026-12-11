import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildTestApp, TEST_ENV } from './helpers.js';

describe('GET /api/health', () => {
  it('returns ok with db state and hardened headers', async () => {
    const res = await request(buildTestApp()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('ignores a malicious incoming request id', async () => {
    const res = await request(buildTestApp())
      .get('/api/health')
      .set('x-request-id', 'bad id <script>');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('error handling', () => {
  it('returns JSON 404 for unknown routes', async () => {
    const res = await request(buildTestApp()).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  it('returns 400 for malformed JSON', async () => {
    const res = await request(buildTestApp())
      .post('/api/health')
      .set('content-type', 'application/json')
      .send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error).toBeTypeOf('string');
  });
});

describe('loadConfig', () => {
  it('rejects a short JWT secret without echoing it', () => {
    const load = () => loadConfig({ ...TEST_ENV, JWT_SECRET: 'short-secret' });
    expect(load).toThrow(/JWT_SECRET/);
    expect(load).not.toThrow(/short-secret/);
  });

  it('treats empty strings as unset', () => {
    const cfg = loadConfig({ ...TEST_ENV, WEB_URL: '', COOKIE_DOMAIN: '' });
    expect(cfg.WEB_URL).toBe('http://localhost:5173');
    expect(cfg.COOKIE_DOMAIN).toBeUndefined();
  });

  it('reports a missing variable as required', () => {
    const { MONGODB_URI: _omit, ...env } = TEST_ENV;
    expect(() => loadConfig(env)).toThrow(/MONGODB_URI: required \(set it in \.env\)/);
  });

  it('rejects a non-mongo URI', () => {
    expect(() => loadConfig({ ...TEST_ENV, MONGODB_URI: 'http://x' })).toThrow(/MONGODB_URI/);
  });
});
