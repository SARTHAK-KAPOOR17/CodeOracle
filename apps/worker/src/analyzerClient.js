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

const responseSchema = z.object({
  findings: z.array(z.unknown()),
  files_changed: z.number().int().nonnegative(),
  llm_tokens: z.object({ input: z.number(), output: z.number() }).default({ input: 0, output: 0 }),
  duration_ms: z.number().nonnegative(),
  tools: z.array(toolRun).default([]),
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
export function createAnalyzerClient({ baseUrl, internalToken, timeoutMs, fetchImpl = fetch }) {
  return {
    /** POST /v1/analyze. Findings that fail validation are dropped and counted. */
    async analyze(body) {
      let res;
      try {
        res = await fetchImpl(new URL('/v1/analyze', baseUrl), {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new AnalyzerError(`analyzer unreachable: ${err.name}`, 0);
      }
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = typeof data?.detail === 'string' ? `: ${data.detail.slice(0, 300)}` : '';
        throw new AnalyzerError(`analyzer returned ${res.status}${detail}`, res.status);
      }
      const parsed = responseSchema.safeParse(data);
      if (!parsed.success) throw new AnalyzerError('analyzer returned an invalid response', 502);

      const findings = [];
      let dropped = 0;
      for (const item of parsed.data.findings) {
        const f = finding.safeParse(item);
        if (f.success) findings.push(f.data);
        else dropped += 1;
      }
      return { ...parsed.data, findings, dropped };
    },
  };
}
