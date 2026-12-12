import { z } from 'zod';
import { ISSUE_CATEGORIES, ISSUE_SOURCES, SEVERITIES } from '@faultline/shared/models';

const finding = z.object({
  source: z.enum(ISSUE_SOURCES),
  rule_id: z.string().max(200).nullish(),
  file: z.string().min(1).max(1024),
  line_start: z.number().int().positive(),
  line_end: z.number().int().positive(),
  severity: z.enum(SEVERITIES),
  category: z.enum(ISSUE_CATEGORIES),
  title: z.string().min(1).max(300),
  explanation: z.string().max(4000).default(''),
  suggestion: z.string().max(4000).nullish(),
  confidence: z.number().min(0).max(1),
  fingerprint: z.string().regex(/^[0-9a-f]{40}$/),
});

const toolRun = z.object({
  name: z.string(),
  status: z.string(),
  duration_ms: z.number(),
  findings: z.number().optional(),
  error: z.string().nullish(),
});

const riskSchema = z.object({
  score: z.number().int().min(0).max(100),
  level: z.enum(['low', 'medium', 'high']),
  factors: z
    .array(
      z.object({
        name: z.enum(['hotspot', 'churn', 'test_gap', 'static_severity', 'size']),
        weight: z.number().int().positive(),
        signal: z.number().min(0).max(1),
        points: z.number().min(0),
      }),
    )
    .max(5),
  reasons: z.array(z.string().max(500)).max(3),
  history: z.enum(['ok', 'unavailable', 'not_needed']),
});

const responseSchema = z.object({
  findings: z.array(z.unknown()),
  files_changed: z.number().int().nonnegative(),
  llm_tokens: z.object({ input: z.number(), output: z.number() }).default({ input: 0, output: 0 }),
  duration_ms: z.number().nonnegative(),
  tools: z.array(toolRun).default([]),
  risk: z.unknown().optional(), // validated on its own: a bad score must not drop the findings
});

const fixResponseSchema = z.object({
  fixes: z
    .array(
      z.object({
        issue_id: z.string().regex(/^[0-9a-f]{24}$/),
        status: z.enum(['ok', 'invalid', 'skipped', 'failed']),
        diff: z.string().max(60_000).nullish(),
        explanation: z.string().max(1000).nullish(),
        error: z.string().max(500).nullish(),
        mode: z.enum(['100644', '100755']).default('100644'),
      }),
    )
    .max(3),
  llm_tokens: z.object({ input: z.number(), output: z.number() }).default({ input: 0, output: 0 }),
  duration_ms: z.number().nonnegative(),
});

const indexResponseSchema = z.object({
  status: z.enum(['indexed', 'skipped']),
  chunks: z.number().int().nonnegative().default(0),
  files: z.number().int().nonnegative().default(0),
  skipped_files: z.number().int().nonnegative().default(0),
  truncated: z.boolean().default(false),
  duration_ms: z.number().nonnegative(),
  reason: z.string().nullish(),
});

export class AnalyzerError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'AnalyzerError';
    this.status = status;
  }

  /** 4xx (except timeout/rate limit) means the request itself is wrong: retrying won't help. */
  get retryable() {
    return !(this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 429);
  }
}

/** HTTP client for the analyzer's /v1 API (X-Internal-Token auth). */
export function createAnalyzerClient({
  baseUrl,
  internalToken,
  timeoutMs,
  indexTimeoutMs = timeoutMs,
  fixTimeoutMs = timeoutMs,
  fetchImpl = fetch,
}) {
  async function post(path, body, timeout) {
    let res;
    try {
      res = await fetchImpl(new URL(path, baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      throw new AnalyzerError(`analyzer unreachable: ${err.name}`, 0);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = typeof data?.detail === 'string' ? `: ${data.detail.slice(0, 300)}` : '';
      throw new AnalyzerError(`analyzer returned ${res.status}${detail}`, res.status);
    }
    return data;
  }

  return {
    /** POST /v1/index: chunk + embed the repo at `sha` (Day 6). */
    async index(body) {
      const parsed = indexResponseSchema.safeParse(await post('/v1/index', body, indexTimeoutMs));
      if (!parsed.success) throw new AnalyzerError('analyzer returned an invalid response', 502);
      return parsed.data;
    },

    /** POST /v1/fix: validated diffs for up to 3 issues (Day 8). */
    async fix(body) {
      const parsed = fixResponseSchema.safeParse(await post('/v1/fix', body, fixTimeoutMs));
      if (!parsed.success) throw new AnalyzerError('analyzer returned an invalid response', 502);
      return parsed.data;
    },

    /** POST /v1/analyze. Findings that fail validation are dropped and counted. */
    async analyze(body) {
      const data = await post('/v1/analyze', body, timeoutMs);
      const parsed = responseSchema.safeParse(data);
      if (!parsed.success) throw new AnalyzerError('analyzer returned an invalid response', 502);

      const findings = [];
      let dropped = 0;
      for (const item of parsed.data.findings) {
        const f = finding.safeParse(item);
        if (f.success) findings.push(f.data);
        else dropped += 1;
      }
      const risk = riskSchema.safeParse(parsed.data.risk);
      return { ...parsed.data, findings, dropped, risk: risk.success ? risk.data : null };
    },
  };
}
