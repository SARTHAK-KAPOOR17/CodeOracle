import { describe, expect, it, vi } from 'vitest';
import { AnalyzerError, createAnalyzerClient } from '../src/analyzerClient.js';

const INTERNAL = 'i'.repeat(32);
const good = {
  source: 'semgrep',
  rule_id: 'x',
  file: 'a.js',
  line_start: 1,
  line_end: 1,
  severity: 'high',
  category: 'security',
  title: 'Eval of user input',
  explanation: '',
  suggestion: null,
  confidence: 0.7,
  fingerprint: 'c'.repeat(40),
};

function client(response) {
  const fetchImpl = vi.fn(async () => response);
  return {
    fetchImpl,
    analyzer: createAnalyzerClient({
      baseUrl: 'http://analyzer:8000',
      internalToken: INTERNAL,
      timeoutMs: 1000,
      fetchImpl,
    }),
  };
}

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

describe('analyzer client', () => {
  it('sends the internal token and drops invalid findings', async () => {
    const { analyzer, fetchImpl } = client(
      json(200, {
        findings: [good, { ...good, severity: 'apocalyptic' }, { ...good, line_start: -1 }],
        files_changed: 1,
        duration_ms: 5,
      }),
    );
    const result = await analyzer.analyze({ repo_full_name: 'o/r' });
    expect(result.findings).toHaveLength(1);
    expect(result.dropped).toBe(2);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe('http://analyzer:8000/v1/analyze');
    expect(init.headers['x-internal-token']).toBe(INTERNAL);
  });

  it('keeps a valid risk score and drops an invalid one without losing findings', async () => {
    const risk = {
      score: 72,
      level: 'high',
      factors: [{ name: 'hotspot', weight: 30, signal: 0.7, points: 21 }],
      reasons: ['`src/payment.js` had 7 bug-fix commits in the last year'],
      history: 'ok',
    };
    const body = { findings: [good], files_changed: 1, duration_ms: 5, risk };
    const ok = await client(json(200, body)).analyzer.analyze({});
    expect(ok.risk).toEqual(risk);

    const bad = await client(
      json(200, { ...body, risk: { ...risk, score: 900 } }),
    ).analyzer.analyze({});
    expect(bad.risk).toBeNull();
    expect(bad.findings).toHaveLength(1);

    const none = await client(json(200, { ...body, risk: null })).analyzer.analyze({});
    expect(none.risk).toBeNull();
  });

  it('classifies errors as retryable or not', async () => {
    const err502 = await client(json(502, { detail: 'git fetch failed' }))
      .analyzer.analyze({})
      .catch((e) => e);
    expect(err502).toBeInstanceOf(AnalyzerError);
    expect(err502.message).toContain('git fetch failed');
    expect(err502.retryable).toBe(true);

    const err422 = await client(json(422, { detail: [] }))
      .analyzer.analyze({})
      .catch((e) => e);
    expect(err422.retryable).toBe(false);

    const malformed = await client(json(200, { nope: true }))
      .analyzer.analyze({})
      .catch((e) => e);
    expect(malformed.retryable).toBe(true);
  });

  it('treats network failures as retryable', async () => {
    const fetchImpl = vi.fn(async () => Promise.reject(new TypeError('fetch failed')));
    const analyzer = createAnalyzerClient({
      baseUrl: 'http://analyzer:8000',
      internalToken: INTERNAL,
      timeoutMs: 1000,
      fetchImpl,
    });
    const err = await analyzer.analyze({}).catch((e) => e);
    expect(err.retryable).toBe(true);
  });

  it('posts index requests and validates the response', async () => {
    const { analyzer, fetchImpl } = client(
      json(200, { status: 'indexed', chunks: 3, files: 1, duration_ms: 50 }),
    );
    const body = {
      repo_id: 'a'.repeat(24),
      repo_full_name: 'o/r',
      token: 't',
      sha: 'b'.repeat(40),
    };
    expect(await analyzer.index(body)).toMatchObject({ status: 'indexed', chunks: 3 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe('http://analyzer:8000/v1/index');
    expect(init.headers['x-internal-token']).toBe(INTERNAL);

    await expect(client(json(200, { status: 'weird' })).analyzer.index(body)).rejects.toThrow(
      /invalid response/,
    );
    const err = await client(json(503, { detail: 'secret scan failed' }))
      .analyzer.index(body)
      .catch((e) => e);
    expect(err).toBeInstanceOf(AnalyzerError);
    expect(err.retryable).toBe(true);
  });
});
