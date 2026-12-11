import { UnrecoverableError } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Analysis, Issue, Repo } from '@faultline/shared/models';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { AnalyzerError } from '../src/analyzerClient.js';
import { createLogger } from '../src/logger.js';
import { countBySeverity, createAnalysisProcessor } from '../src/processors/analysis.js';
import { isFinalFailure } from '../src/workers.js';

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

function deps({ analyze, createInstallationToken } = {}) {
  return {
    githubApp: {
      createInstallationToken: createInstallationToken ?? vi.fn(async () => ({ token: TOKEN })),
    },
    analyzer: {
      analyze:
        analyze ??
        vi.fn(async () =>
          analyzerResult([
            finding(),
            finding({
              source: 'eslint',
              rule_id: 'no-undef',
              line_start: 12,
              line_end: 12,
              severity: 'high',
              category: 'bug',
              title: "'c' is not defined.",
              fingerprint: 'b'.repeat(40),
            }),
          ]),
        ),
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
  it('calls the analyzer with an installation token and stores issues + counts', async () => {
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
    });

    const done = await Analysis.findById(a._id).lean();
    expect(done.status).toBe('completed');
    expect(done.counts).toEqual({ critical: 1, high: 1, medium: 0, low: 0 });
    expect(done.durationMs).toBeGreaterThanOrEqual(0);

    const issues = await Issue.find({ analysisId: a._id }).sort({ lineStart: 1 }).lean();
    expect(issues.map((i) => [i.source, i.file, i.lineStart, i.severity])).toEqual([
      ['gitleaks', 'src/user.js', 4, 'critical'],
      ['eslint', 'src/user.js', 12, 'high'],
    ]);
    expect(String(issues[0].repoId)).toBe(String(a.repoId));
  });

  it('replaces issues on retry instead of duplicating them', async () => {
    const a = await makeAnalysis();
    const { process } = createAnalysisProcessor(deps());
    await process(jobData(a), { log });
    await Analysis.updateOne({ _id: a._id }, { status: 'running' }); // simulate a retry
    await process(jobData(a), { log });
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
