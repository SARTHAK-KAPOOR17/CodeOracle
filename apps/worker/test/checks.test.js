import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_NAME,
  buildCheckRun,
  conclusionFor,
  formatCheckSummary,
  riskLevel,
  toStoredRisk,
  upsertCheckRun,
} from '../src/github/checks.js';

const analyzerRisk = {
  score: 72,
  level: 'high',
  factors: [
    { name: 'hotspot', weight: 30, signal: 0.7, points: 21 },
    { name: 'churn', weight: 20, signal: 0.4, points: 8 },
    { name: 'test_gap', weight: 20, signal: 1, points: 20 },
    { name: 'static_severity', weight: 20, signal: 0.6, points: 12 },
    { name: 'size', weight: 10, signal: 1, points: 10.5 },
  ],
  reasons: ['`src/payment.js` had 7 bug-fix commits in the last year', 'x', 'y', 'z'],
  history: 'ok',
};

describe('risk check run', () => {
  it.each([
    [0, 'success', 'low'],
    [39, 'success', 'low'],
    [40, 'neutral', 'medium'],
    [69, 'neutral', 'medium'],
    [70, 'failure', 'high'],
    [100, 'failure', 'high'],
  ])('score %i -> %s', (score, conclusion, level) => {
    expect(conclusionFor(score)).toBe(conclusion);
    expect(riskLevel(score)).toBe(level);
  });

  it('honours configured thresholds', () => {
    const thresholds = { warnAt: 20, failAt: 50 };
    expect(conclusionFor(19, thresholds)).toBe('success');
    expect(conclusionFor(20, thresholds)).toBe('neutral');
    expect(conclusionFor(50, thresholds)).toBe('failure');
  });

  it('maps the analyzer factors to the stored breakdown, keeping 3 reasons', () => {
    expect(toStoredRisk(analyzerRisk)).toEqual({
      riskScore: 72,
      riskBreakdown: { hotspot: 21, churn: 8, testGap: 20, staticSeverity: 12, size: 10.5 },
      riskReasons: analyzerRisk.reasons.slice(0, 3),
      riskHistory: 'ok',
    });
    expect(toStoredRisk(null)).toBeNull();
    expect(toStoredRisk({ score: 'high' })).toBeNull();
  });

  it('builds a completed check with a breakdown table and escaped reasons', () => {
    const analysis = {
      _id: 'a1',
      ...toStoredRisk({ ...analyzerRisk, reasons: ['`src/x.js` @team <script>'] }),
    };
    const run = buildCheckRun(analysis, {
      headSha: 'f'.repeat(40),
      detailsUrl: 'https://app.example.com/analyses/a1',
    });
    expect(run).toMatchObject({
      name: CHECK_NAME,
      head_sha: 'f'.repeat(40),
      status: 'completed',
      conclusion: 'failure',
      external_id: 'a1',
      details_url: 'https://app.example.com/analyses/a1',
      output: { title: 'Risk 72/100 · high' },
    });
    const summary = run.output.summary;
    expect(summary).toContain('**Bug Risk Score: 72/100** 🔴 high');
    expect(summary).toContain('| Hotspot (bug-fix history) | 21 | 30 |');
    expect(summary).toContain('| Change size | 10.5 | 10 |');
    expect(summary).not.toContain('<script>');
    expect(summary).not.toContain('@team');
  });

  it('notes when git history was unavailable', () => {
    const summary = formatCheckSummary({ riskScore: 20, riskHistory: 'unavailable' });
    expect(summary).toContain('hotspot and churn were not scored');
    expect(summary).toContain('| Churn (90 days) | 0 | 20 |');
  });

  it('updates an existing check run and recreates it if GitHub lost it', async () => {
    const request = vi.fn(async (route) => {
      if (route.startsWith('PATCH')) throw Object.assign(new Error('gone'), { status: 404 });
      return { data: { id: 9 } };
    });
    const run = { name: CHECK_NAME, head_sha: 'f'.repeat(40), status: 'completed' };
    const id = await upsertCheckRun({ request }, { owner: 'o', repo: 'r', checkRunId: 8, run });
    expect(id).toBe(9);
    const [patchRoute, patchParams] = request.mock.calls[0];
    expect(patchRoute).toBe('PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}');
    expect(patchParams).not.toHaveProperty('head_sha'); // cannot be changed on update
    expect(request.mock.calls[1][0]).toBe('POST /repos/{owner}/{repo}/check-runs');
  });
});
