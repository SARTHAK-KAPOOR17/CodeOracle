import { UnrecoverableError } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Analysis, Repo } from '@faultline/shared/models';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { createLogger } from '../src/logger.js';
import { createAnalysisProcessor } from '../src/processors/analysis.js';
import { isFinalFailure } from '../src/workers.js';

const log = createLogger({ level: 'silent' });
const SHA = 'e'.repeat(40);

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

async function makeAnalysis(status = 'queued') {
  const repo = await Repo.create({ githubRepoId: 1, fullName: 'o/r', installationId: 1 });
  return Analysis.create({ repoId: repo._id, prNumber: 1, headSha: SHA, baseSha: SHA, status });
}

describe('analysis processor (placeholder)', () => {
  const { process, onFinalFailure } = createAnalysisProcessor({ simulatedMs: 5 });

  it('moves queued → running → completed with timing', async () => {
    const a = await makeAnalysis();
    await process({ analysisId: String(a._id) }, { log });
    const done = await Analysis.findById(a._id).lean();
    expect(done.status).toBe('completed');
    expect(done.startedAt).toBeInstanceOf(Date);
    expect(done.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('skips an already-completed analysis (idempotent retries)', async () => {
    const a = await makeAnalysis('completed');
    await expect(process({ analysisId: String(a._id) }, { log })).resolves.toEqual({
      skipped: true,
    });
  });

  it('fails unrecoverably when the analysis does not exist', async () => {
    await expect(process({ analysisId: '0'.repeat(24) }, { log })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('marks the analysis failed after the final attempt with a truncated error', async () => {
    const a = await makeAnalysis('running');
    await onFinalFailure({ data: { analysisId: String(a._id) } }, new Error('x'.repeat(2000)));
    const failed = await Analysis.findById(a._id).lean();
    expect(failed.status).toBe('failed');
    expect(failed.error).toHaveLength(500);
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
