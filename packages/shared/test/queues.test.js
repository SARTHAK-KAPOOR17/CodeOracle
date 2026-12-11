import { describe, expect, it } from 'vitest';
import { QUEUES, analysisJobId, parseJob } from '../src/queues.js';

const SHA = 'a'.repeat(40);
const OID = 'b'.repeat(24);

describe('job schemas', () => {
  const valid = {
    analysisId: OID,
    installationId: 1,
    repoFullName: 'octo/repo',
    prNumber: 7,
    baseSha: SHA,
    headSha: SHA,
  };

  it('accepts a valid analysis job', () => {
    expect(parseJob(QUEUES.ANALYSIS, valid)).toEqual(valid);
  });

  it('rejects unknown keys', () => {
    expect(() => parseJob(QUEUES.ANALYSIS, { ...valid, extra: 1 })).toThrow();
  });

  it('rejects malformed sha and repo name', () => {
    expect(() => parseJob(QUEUES.ANALYSIS, { ...valid, headSha: 'nope' })).toThrow();
    expect(() => parseJob(QUEUES.ANALYSIS, { ...valid, repoFullName: '../etc' })).toThrow();
  });

  it('caps autofix issues at 3', () => {
    const job = {
      analysisId: OID,
      issueIds: [OID, OID, OID, OID],
      installationId: 1,
      repoFullName: 'octo/repo',
      prNumber: 1,
      headSha: SHA,
      headRef: 'feature',
    };
    expect(() => parseJob(QUEUES.AUTOFIX, job)).toThrow();
  });

  it('throws on unknown queue', () => {
    expect(() => parseJob('nope', {})).toThrow(/Unknown queue/);
  });

  it('builds deterministic dedupe ids without colons', () => {
    const id = analysisJobId({ repoId: OID, prNumber: 7, headSha: SHA });
    expect(id).toBe(`${OID}-7-${SHA}`);
    expect(id).not.toContain(':');
  });
});
