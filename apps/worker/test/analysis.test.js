import { UnrecoverableError } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Analysis, Issue, Repo } from '@faultline/shared/models';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { AnalyzerError } from '../src/analyzerClient.js';
import { createLogger } from '../src/logger.js';
import { SUMMARY_MARKER } from '../src/github/comments.js';
import {
  countBySeverity,
  createAnalysisProcessor,
  estimateCost,
} from '../src/processors/analysis.js';
import { isFinalFailure } from '../src/workers.js';
import { fakeOctokit } from './fakeOctokit.js';

const log = createLogger({ level: 'silent' });
const SHA = 'e'.repeat(40);
const BASE = 'b'.repeat(40);
const TOKEN = 'ghs_installation_token_value';

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

async function makeAnalysis(status = 'queued') {
  const repo = await Repo.create({ githubRepoId: 1, fullName: 'o/r', installationId: 1 });
  return Analysis.create({
    repoId: repo._id,
    prNumber: 1,
    headSha: SHA,
    baseSha: BASE,
    prTitle: 'Add payments',
    status,
  });
}

const finding = (overrides = {}) => ({
  source: 'gitleaks',
  rule_id: 'aws-access-token',
  file: 'src/user.js',
  line_start: 4,
  line_end: 4,
  severity: 'critical',
  category: 'secret',
  title: 'Hardcoded secret: AWS',
  explanation: 'rotate it',
  suggestion: null,
  confidence: 0.9,
  fingerprint: 'a'.repeat(40),
  ...overrides,
});

const analyzerResult = (findings) => ({
  findings,
  files_changed: 2,
  llm_tokens: { input: 0, output: 0 },
  duration_ms: 1200,
  tools: [{ name: 'eslint', status: 'ok', duration_ms: 10 }],
  dropped: 0,
});

function deps({ analyze, createInstallationToken, octokit, getInstallationOctokit } = {}) {
  const gh = octokit ?? fakeOctokit();
  return {
    octokit: gh,
    appId: 123,
    pricing: { inputPerMTok: 0.3, outputPerMTok: 2.5 },
    githubApp: {
      createInstallationToken: createInstallationToken ?? vi.fn(async () => ({ token: TOKEN })),
      getInstallationOctokit: getInstallationOctokit ?? vi.fn(async () => gh),
    },
    analyzer: {
      analyze:
        analyze ??
        vi.fn(async () => ({
          ...analyzerResult([
            finding(),
            finding({
              source: 'llm',
              rule_id: null,
              line_start: 12,
              line_end: 12,
              severity: 'high',
              category: 'logic',
              title: 'Balance check is inverted',
              fingerprint: 'b'.repeat(40),
            }),
          ]),
          llm_tokens: { input: 1_000_000, output: 100_000 },
        })),
    },
  };
}

const jobData = (a) => ({
  analysisId: String(a._id),
  installationId: 55,
  repoFullName: 'o/r',
  prNumber: 1,
  baseSha: BASE,
  headSha: SHA,
});

describe('analysis processor', () => {
  it('analyzes, stores issues + counts + cost, posts a review and a summary', async () => {
    const a = await makeAnalysis();
    const d = deps();
    await createAnalysisProcessor(d).process(jobData(a), { log });

    expect(d.githubApp.createInstallationToken).toHaveBeenCalledWith(55);
    expect(d.analyzer.analyze).toHaveBeenCalledWith({
      repo_full_name: 'o/r',
      token: TOKEN,
      base_sha: BASE,
      head_sha: SHA,
      pr_title: 'Add payments',
      pr_body: 'Adds payments. @someone please review',
      repo_id: String(a.repoId),
    });

    const done = await Analysis.findById(a._id).lean();
    expect(done.status).toBe('completed');
    expect(done.counts).toEqual({ critical: 1, high: 1, medium: 0, low: 0 });
    expect(done.llmTokens).toEqual({ input: 1_000_000, output: 100_000 });
    expect(done.costUsd).toBeCloseTo(0.55);
    expect(done.reviewId).toBe(77);
    expect(done.summaryCommentId).toBe(1000);
    expect(done.durationMs).toBeGreaterThanOrEqual(0);

    const issues = await Issue.find({ analysisId: a._id }).sort({ lineStart: 1 }).lean();
    expect(issues.map((i) => [i.source, i.lineStart, i.severity, i.postedInline])).toEqual([
      ['gitleaks', 4, 'critical', true],
      ['llm', 12, 'high', true],
    ]);
    expect(String(issues[0].repoId)).toBe(String(a.repoId));

    expect(d.octokit.state.reviews[0].comments).toHaveLength(2);
    expect(d.octokit.state.comments).toHaveLength(1);
    expect(d.octokit.state.comments[0].body).toContain(SUMMARY_MARKER);
    expect(d.octokit.state.comments[0].body).toContain('💬');
  });

  it('updates the same summary comment on a new push instead of adding one', async () => {
    const d = deps();
    const first = await makeAnalysis();
    await createAnalysisProcessor(d).process(jobData(first), { log });

    const head2 = 'c'.repeat(40);
    const second = await Analysis.create({
      repoId: first.repoId,
      prNumber: 1,
      headSha: head2,
      baseSha: BASE,
    });
    await createAnalysisProcessor(d).process({ ...jobData(second), headSha: head2 }, { log });

    expect(d.octokit.state.comments).toHaveLength(1);
    expect(d.octokit.state.comments[0].body).toContain('Updated for commit ccccccc');
    expect((await Analysis.findById(second._id).lean()).summaryCommentId).toBe(1000);
  });

  it('resumes after a crash without re-running the analyzer or re-posting the review', async () => {
    const a = await makeAnalysis();
    const d = deps();
    const { process } = createAnalysisProcessor(d);
    await process(jobData(a), { log });
    await Analysis.updateOne({ _id: a._id }, { status: 'running' }); // simulate a retry
    await process(jobData(a), { log });

    expect(d.analyzer.analyze).toHaveBeenCalledTimes(1);
    expect(d.octokit.state.reviews).toHaveLength(1);
    expect(d.octokit.state.comments).toHaveLength(1);
    expect(await Issue.countDocuments({ analysisId: a._id })).toBe(2);
  });

  it('keeps results and completes when comments are forbidden (403)', async () => {
    const a = await makeAnalysis();
    const octokit = fakeOctokit({
      failReview: Object.assign(new Error('Resource not accessible'), { status: 403 }),
    });
    await createAnalysisProcessor(deps({ octokit })).process(jobData(a), { log });
    const done = await Analysis.findById(a._id).lean();
    expect(done.status).toBe('completed');
    expect(done.error).toMatch(/could not post PR comments \(403\)/);
    expect(await Issue.countDocuments({ analysisId: a._id })).toBe(2);
  });

  it('skips an already-completed analysis without calling GitHub', async () => {
    const a = await makeAnalysis('completed');
    const d = deps();
    await expect(createAnalysisProcessor(d).process(jobData(a), { log })).resolves.toEqual({
      skipped: true,
    });
    expect(d.githubApp.createInstallationToken).not.toHaveBeenCalled();
  });

  it('fails unrecoverably when the analysis does not exist', async () => {
    await expect(
      createAnalysisProcessor(deps()).process({ ...jobData({ _id: '0'.repeat(24) }) }, { log }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('does not retry when the installation is gone', async () => {
    const a = await makeAnalysis();
    const gone = Object.assign(new Error('Not Found'), { status: 404 });
    const d = deps({ createInstallationToken: vi.fn(async () => Promise.reject(gone)) });
    await expect(createAnalysisProcessor(d).process(jobData(a), { log })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('retries analyzer/upstream errors but not bad requests', async () => {
    const a = await makeAnalysis();
    const upstream = deps({
      analyze: vi.fn(async () => Promise.reject(new AnalyzerError('analyzer returned 502', 502))),
    });
    const err = await createAnalysisProcessor(upstream)
      .process(jobData(a), { log })
      .catch((e) => e);
    expect(err).toBeInstanceOf(AnalyzerError);
    expect(err).not.toBeInstanceOf(UnrecoverableError);

    const bad = deps({
      analyze: vi.fn(async () => Promise.reject(new AnalyzerError('analyzer returned 422', 422))),
    });
    await expect(createAnalysisProcessor(bad).process(jobData(a), { log })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('marks the analysis failed after the final attempt with a truncated error', async () => {
    const a = await makeAnalysis('running');
    const { onFinalFailure } = createAnalysisProcessor(deps());
    await onFinalFailure({ data: { analysisId: String(a._id) } }, new Error('x'.repeat(2000)));
    const failed = await Analysis.findById(a._id).lean();
    expect(failed.status).toBe('failed');
    expect(failed.error).toHaveLength(500);
  });
});

const RISK = {
  score: 72,
  level: 'high',
  factors: [
    { name: 'hotspot', weight: 30, signal: 0.7, points: 21 },
    { name: 'churn', weight: 20, signal: 0.4, points: 8 },
    { name: 'test_gap', weight: 20, signal: 1, points: 20 },
    { name: 'static_severity', weight: 20, signal: 0.6, points: 12 },
    { name: 'size', weight: 10, signal: 1, points: 10 },
  ],
  reasons: ['`src/payment.js` had 7 bug-fix commits in the last year'],
  history: 'ok',
};

function riskDeps(options = {}) {
  const d = deps(options);
  d.analyzer.analyze = vi.fn(async () => ({ ...analyzerResult([finding()]), risk: RISK }));
  return { ...d, webUrl: 'https://app.example.com' };
}

describe('risk score + check run (Day 7)', () => {
  it('stores the score, adds it to the summary and publishes a failing check', async () => {
    const a = await makeAnalysis();
    const d = riskDeps();
    await createAnalysisProcessor(d).process(jobData(a), { log });

    const done = await Analysis.findById(a._id).lean();
    expect(done.riskScore).toBe(72);
    expect(done.riskBreakdown).toEqual({
      hotspot: 21,
      churn: 8,
      testGap: 20,
      staticSeverity: 12,
      size: 10,
    });
    expect(done.riskReasons).toEqual(RISK.reasons);
    expect(done.checkRunId).toBe(5000);

    const [run] = d.octokit.state.checkRuns;
    expect(run).toMatchObject({
      owner: 'o',
      repo: 'r',
      name: 'Faultline Risk',
      head_sha: SHA,
      conclusion: 'failure',
      details_url: `https://app.example.com/analyses/${a._id}`,
    });
    const summary = d.octokit.state.comments[0].body;
    expect(summary).toContain('**Bug Risk Score: 72/100** 🔴 high');
    expect(summary).toContain('had 7 bug-fix commits');
    expect(summary).toContain(`[Open in Faultline](https://app.example.com/analyses/${a._id})`);
  });

  it('updates the same check run on a retry instead of adding a second one', async () => {
    const a = await makeAnalysis();
    const d = riskDeps();
    const { process } = createAnalysisProcessor(d);
    await process(jobData(a), { log });
    await Analysis.updateOne({ _id: a._id }, { status: 'running' }); // simulate a retry
    await process(jobData(a), { log });

    expect(d.octokit.state.checkRuns).toHaveLength(1);
    expect(d.octokit.state.checkRuns[0].updates).toBe(1);
  });

  it('uses the configured thresholds', async () => {
    const a = await makeAnalysis();
    const d = { ...riskDeps(), riskThresholds: { warnAt: 50, failAt: 80 } };
    await createAnalysisProcessor(d).process(jobData(a), { log });
    expect(d.octokit.state.checkRuns[0].conclusion).toBe('neutral');
  });

  it('completes with a clear error when the app may not create checks (403)', async () => {
    const a = await makeAnalysis();
    const octokit = fakeOctokit({
      failCheck: Object.assign(new Error('Resource not accessible'), { status: 403 }),
    });
    await createAnalysisProcessor(riskDeps({ octokit })).process(jobData(a), { log });
    const done = await Analysis.findById(a._id).lean();
    expect(done.status).toBe('completed');
    expect(done.riskScore).toBe(72);
    expect(done.error).toMatch(/could not create the risk check \(403; needs Checks: write\)/);
    expect(octokit.state.comments).toHaveLength(1); // the summary was still posted
  });

  it('retries when GitHub fails transiently while creating the check', async () => {
    const a = await makeAnalysis();
    const octokit = fakeOctokit({
      failCheck: Object.assign(new Error('Bad gateway'), { status: 502 }),
    });
    await expect(
      createAnalysisProcessor(riskDeps({ octokit })).process(jobData(a), { log }),
    ).rejects.toThrow('Bad gateway');
  });

  it('publishes no check when the analyzer returned no score', async () => {
    const a = await makeAnalysis();
    const d = deps();
    await createAnalysisProcessor(d).process(jobData(a), { log });
    expect(d.octokit.state.checkRuns).toHaveLength(0);
    expect(d.octokit.state.comments[0].body).not.toContain('Risk Score');
  });
});

describe('estimateCost', () => {
  it('uses per-1M-token prices and is undefined without them', () => {
    const prices = { inputPerMTok: 0.3, outputPerMTok: 2.5 };
    expect(estimateCost({ input: 2_000_000, output: 1_000_000 }, prices)).toBe(3.1);
    expect(estimateCost({ input: 10, output: 10 }, {})).toBeUndefined();
  });
});

describe('countBySeverity', () => {
  it('counts every severity, including zeros', () => {
    expect(countBySeverity([{ severity: 'low' }, { severity: 'low' }])).toEqual({
      critical: 0,
      high: 0,
      medium: 0,
      low: 2,
    });
  });
});

describe('isFinalFailure', () => {
  it('is final only after all attempts or for unrecoverable errors', () => {
    expect(isFinalFailure({ attemptsMade: 1, opts: { attempts: 3 } }, new Error('x'))).toBe(false);
    expect(isFinalFailure({ attemptsMade: 3, opts: { attempts: 3 } }, new Error('x'))).toBe(true);
    expect(
      isFinalFailure({ attemptsMade: 1, opts: { attempts: 3 } }, new UnrecoverableError('x')),
    ).toBe(true);
  });
});

describe('analysis -> indexing trigger (Day 6)', () => {
  it('queues indexing when the repository has no index yet', async () => {
    const a = await makeAnalysis();
    const enqueueIndex = vi.fn(async () => 'job');
    const d = deps();
    await createAnalysisProcessor({ ...d, enqueueIndex }).process(jobData(a), { log });
    expect(enqueueIndex).toHaveBeenCalledWith({
      repoId: String(a.repoId),
      installationId: 55,
      repoFullName: 'o/r',
    });
    expect((await Analysis.findById(a._id).lean()).status).toBe('completed');
  });

  it('does not queue indexing for an indexed repo, and survives enqueue failures', async () => {
    const a = await makeAnalysis();
    await Repo.updateOne({ _id: a.repoId }, { $set: { indexedSha: 'f'.repeat(40) } });
    const enqueueIndex = vi.fn(async () => 'job');
    await createAnalysisProcessor({ ...deps(), enqueueIndex }).process(jobData(a), {
      log,
    });
    expect(enqueueIndex).not.toHaveBeenCalled();

    await Repo.updateOne({ _id: a.repoId }, { $unset: { indexedSha: 1 } });
    const b = await Analysis.create({
      repoId: a.repoId,
      prNumber: 2,
      headSha: 'c'.repeat(40),
      baseSha: BASE,
      status: 'queued',
    });
    const failing = vi.fn(async () => {
      throw new Error('redis down');
    });
    await createAnalysisProcessor({ ...deps(), enqueueIndex: failing }).process(
      { ...jobData(b), prNumber: 2, headSha: 'c'.repeat(40) },
      { log },
    );
    expect(failing).toHaveBeenCalled();
    expect((await Analysis.findById(b._id).lean()).status).toBe('completed');
  });
});

describe('analysis -> auto-fix trigger (Day 8)', () => {
  const withHead = async (fromFork) => {
    const a = await makeAnalysis();
    await Analysis.updateOne({ _id: a._id }, { $set: { headRef: 'feature/pay', fromFork } });
    return a;
  };

  it('queues the high non-secret issue, not the leaked secret', async () => {
    const a = await withHead(false);
    const enqueueAutofix = vi.fn(async () => 'fix-1');
    await createAnalysisProcessor({ ...deps(), enqueueAutofix }).process(jobData(a), { log });
    const llmIssue = await Issue.findOne({ analysisId: a._id, category: 'logic' }).lean();
    expect(enqueueAutofix).toHaveBeenCalledWith({
      analysisId: String(a._id),
      issueIds: [String(llmIssue._id)],
      installationId: 55,
      repoFullName: 'o/r',
      prNumber: 1,
      headSha: SHA,
      headRef: 'feature/pay',
    });
  });

  it('never queues fixes for fork PRs or unknown heads, and survives a queue error', async () => {
    for (const fromFork of [true, undefined]) {
      await clearTestMongo();
      const a = await withHead(fromFork);
      const enqueueAutofix = vi.fn();
      await createAnalysisProcessor({ ...deps(), enqueueAutofix }).process(jobData(a), { log });
      expect(enqueueAutofix).not.toHaveBeenCalled();
    }
    await clearTestMongo();
    const a = await withHead(false);
    const enqueueAutofix = vi.fn(async () => {
      throw new Error('redis down');
    });
    await createAnalysisProcessor({ ...deps(), enqueueAutofix }).process(jobData(a), { log });
    expect((await Analysis.findById(a._id).lean()).status).toBe('completed');
  });
});
