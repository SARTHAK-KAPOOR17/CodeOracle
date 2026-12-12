import { describe, expect, it } from 'vitest';
import { redactUrl, serializeRequest } from '../src/logger.js';

describe('request log redaction', () => {
  it('hides the OAuth code and state in URLs', () => {
    expect(
      redactUrl('/api/auth/github/callback?code=abc123&state=s3cr3t&iss=https%3A%2F%2Fgithub.com'),
    ).toBe(
      '/api/auth/github/callback?code=[REDACTED]&state=[REDACTED]&iss=https%3A%2F%2Fgithub.com',
    );
  });

  it('leaves other URLs unchanged', () => {
    expect(redactUrl('/api/repos?page=2')).toBe('/api/repos?page=2');
    expect(redactUrl('/api/me')).toBe('/api/me');
    expect(redactUrl(undefined)).toBeUndefined();
  });

  it('redacts the serialized request url and query', () => {
    const out = serializeRequest({
      method: 'GET',
      url: '/api/install/callback?installation_id=5&code=xyz',
      query: { installation_id: '5', code: 'xyz' },
    });
    expect(out.url).toBe('/api/install/callback?installation_id=5&code=[REDACTED]');
    expect(out.query).toEqual({ installation_id: '5', code: '[REDACTED]' });
    expect(JSON.stringify(out)).not.toContain('xyz');
  });
});
