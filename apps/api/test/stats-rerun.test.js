import { LEGAL_VERSION } from '@faultline/shared/privacy';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Analysis, Installation, Repo, User } from '@faultline/shared/models';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { LIMITS, memoryRateStore } from '../src/lib/rateLimit.js';
import { SESSION_COOKIE, signSession } from '../src/lib/session.js';
import { mongoUserRepo } from '../src/models/User.js';
import { buildTestApp, TEST_ENV } from './helpers.js';

const SHA = (c) => c.repeat(40);
const sessionFor = (user) =>
  `${SESSION_COOKIE}=${signSession(user._id, TEST_ENV.JWT_SECRET, { mfa: true })}`;

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

let alice;
let mallory;
let repo;
let done;
let running;
let queues;
let app;

beforeEach(async () => {
  alice = await User.create({ githubId: 100, login: 'alice', termsVersion: LEGAL_VERSION });
  mallory = await User.create({ githubId: 666, login: 'mallory', termsVersion: LEGAL_VERSION });
  await Installation.create({
    installationId: 55,
    accountId: 100,
    accountLogin: 'alice',
    accountType: 'User',
    userId: alice._id,
  });
  await Installation.create({
    installationId: 66,
    accountId: 666,
    accountLogin: 'mallory',
    accountType: 'User',
    userId: mallory._id,
  });
  repo = await Repo.create({ githubRepoId: 1, fullName: 'alice/api', installationId: 55 });
  const other = await Repo.create({ githubRepoId: 2, fullName: 'mallory/x', installationId: 66 });

  done = await Analysis.create({
    repoId: repo._id,
    prNumber: 3,
    headSha: SHA('a'),
    baseSha: SHA('b'),
    status: 'completed',
    riskScore: 40,
    counts: { critical: 1, high: 2, medium: 0, low: 3 },
    llmTokens: { input: 1000, output: 100 },
    costUsd: 0.0012,
    analyzedAt: new Date(),
    reviewPostedAt: new Date(),
    reviewId: 9,
    summaryCommentId: 1234,
  });
  running = await Analysis.create({
    repoId: repo._id,
    prNumber: 3,
    headSha: SHA('c'),
    baseSha: SHA('b'),
    status: 'running',
    riskScore: 60,
    counts: { critical: 0, high: 1, medium: 1, low: 0 },
  });
  await Analysis.create({
    repoId: other._id,
    prNumber: 1,
    headSha: SHA('d'),
    baseSha: SHA('b'),
    status: 'completed',
    counts: { critical: 9, high: 9, medium: 9, low: 9 },
  });

  queues = { analysis: { add: vi.fn(async () => {}) } };
  app = buildTestApp({}, { users: mongoUserRepo, queues });
});

describe('GET /api/stats/overview', () => {
  it("aggregates only the user's repositories", async () => {
    const res = await request(app).get('/api/stats/overview').set('Cookie', sessionFor(alice));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      repos: 1,
      analyses: 2,
      prsAnalyzed: 1,
      completed: 1,
      avgRisk: 50,
      issues: { critical: 1, high: 3, medium: 1, low: 3, total: 8 },
      llm: { inputTokens: 1000, outputTokens: 100, costUsd: 0.0012 },
    });
    expect(res.body.riskOverTime).toHaveLength(1);
    expect(res.body.riskOverTime[0]).toMatchObject({ analyses: 2, avgRisk: 50 });
    expect(res.body.recent).toHaveLength(2);
    expect(res.body.recent[0]).toMatchObject({ repoFullName: 'alice/api', issuesCount: 2 });
  });

  it('returns zeros for a user with no repositories', async () => {
    const nobody = await User.create({ githubId: 7, login: 'nobody', termsVersion: LEGAL_VERSION });
    const res = await request(app).get('/api/stats/overview').set('Cookie', sessionFor(nobody));
    expect(res.body).toMatchObject({ repos: 0, analyses: 0, avgRisk: null, recent: [] });
  });

  it('requires authentication', async () => {
    expect((await request(app).get('/api/stats/overview')).status).toBe(401);
  });
});

describe('POST /api/analyses/:id/rerun', () => {
  const rerun = (id, user, { json = true } = {}) => {
    const req = request(app).post(`/api/analyses/${id}/rerun`).set('Cookie', sessionFor(user));
    return json ? req.send({}) : req;
  };

  it('re-queues a finished analysis with a fresh job id and clears checkpoints', async () => {
    const res = await rerun(done._id, alice);
    expect(res.status).toBe(202);
    expect(res.body.analysis.status).toBe('queued');

    const [name, data, opts] = queues.analysis.add.mock.calls[0];
    expect(name).toBe('analysis');
    expect(data).toMatchObject({ analysisId: String(done._id), installationId: 55, prNumber: 3 });
    expect(opts.jobId).toBe(`${repo._id}-3-${SHA('a')}-rerun-1`);

    const fresh = await Analysis.findById(done._id).lean();
    expect(fresh).toMatchObject({ status: 'queued', rerunCount: 1, summaryCommentId: 1234 });
    expect(fresh.analyzedAt).toBeUndefined();
    // Same head SHA: keep the review checkpoint so inline comments are not posted twice.
    expect(fresh.reviewId).toBe(9);
    expect(fresh.reviewPostedAt).toBeInstanceOf(Date);
  });

  it('refuses a second re-run while the first is queued (no double enqueue)', async () => {
    const [a, b] = await Promise.all([rerun(done._id, alice), rerun(done._id, alice)]);
    expect([a.status, b.status].sort()).toEqual([202, 409]);
    expect(queues.analysis.add).toHaveBeenCalledTimes(1);
    expect((await rerun(running._id, alice)).status).toBe(409);
  });

  it("hides other users' analyses with 404", async () => {
    expect((await rerun(done._id, mallory)).status).toBe(404);
    expect(queues.analysis.add).not.toHaveBeenCalled();
  });

  it('requires a JSON body (CSRF guard)', async () => {
    expect((await rerun(done._id, alice, { json: false })).status).toBe(415);
    expect(queues.analysis.add).not.toHaveBeenCalled();
  });

  it('limits re-runs per user (each one costs LLM tokens)', async () => {
    app = buildTestApp({}, { users: mongoUserRepo, queues, rateLimitStore: memoryRateStore() });
    const statuses = [];
    for (let i = 0; i <= LIMITS.rerun.limit; i += 1) {
      // 409 (already queued) still counts: the limit is on attempts, not successes.
      statuses.push((await rerun(done._id, alice)).status);
    }
    expect(statuses[0]).toBe(202);
    expect(statuses.at(-1)).toBe(429);
    expect(queues.analysis.add).toHaveBeenCalledTimes(1);
    // Another user has their own budget.
    expect((await rerun(done._id, mallory)).status).toBe(404);
  });

  it('marks the analysis failed if enqueueing fails', async () => {
    queues.analysis.add.mockRejectedValueOnce(new Error('redis down'));
    expect((await rerun(done._id, alice)).status).toBe(500);
    expect((await Analysis.findById(done._id).lean()).status).toBe('failed');
  });
});
