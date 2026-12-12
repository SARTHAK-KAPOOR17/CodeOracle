import { LEGAL_VERSION } from '@faultline/shared/privacy';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Analysis, Fix, Installation, Issue, Repo, User } from '@faultline/shared/models';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { SESSION_COOKIE, signSession } from '../src/lib/session.js';
import { mongoUserRepo } from '../src/models/User.js';
import { buildTestApp, TEST_ENV } from './helpers.js';

const SHA = (c) => c.repeat(40);

function fakeGitHubApp({ account = { id: 100, login: 'alice', type: 'User' } } = {}) {
  return {
    installUrl: () => 'https://github.com/apps/faultline-test/installations/new',
    getInstallation: vi.fn(async (id) => ({ id, account, suspended_at: null })),
    listInstallationRepos: vi.fn(async () => [
      { id: 1, full_name: 'alice/api', private: true, default_branch: 'main' },
      { id: 2, full_name: 'alice/web', private: false, default_branch: 'dev' },
    ]),
  };
}

const sessionFor = (user) =>
  `${SESSION_COOKIE}=${signSession(user._id, TEST_ENV.JWT_SECRET, { mfa: true })}`;

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

describe('install flow', () => {
  let alice;
  let mallory;
  let githubApp;
  let app;

  beforeEach(async () => {
    alice = await User.create({ githubId: 100, login: 'alice', termsVersion: LEGAL_VERSION });
    mallory = await User.create({ githubId: 666, login: 'mallory', termsVersion: LEGAL_VERSION });
    githubApp = fakeGitHubApp();
    app = buildTestApp({}, { githubApp, users: mongoUserRepo });
  });

  it('GET /api/install/url requires auth and returns the GitHub install URL', async () => {
    expect((await request(app).get('/api/install/url')).status).toBe(401);
    const res = await request(app).get('/api/install/url').set('Cookie', sessionFor(alice));
    expect(res.body.url).toBe('https://github.com/apps/faultline-test/installations/new');
  });

  it('links a personal installation to its owner and syncs repos', async () => {
    const res = await request(app)
      .get('/api/install/callback?installation_id=55&setup_action=install')
      .set('Cookie', sessionFor(alice));
    expect(res.headers.location).toBe('http://localhost:5173/dashboard?install=success');

    const inst = await Installation.findOne({ installationId: 55 }).lean();
    expect(String(inst.userId)).toBe(String(alice._id));
    const repos = await Repo.find({ installationId: 55 }).sort({ githubRepoId: 1 }).lean();
    expect(repos.map((r) => r.fullName)).toEqual(['alice/api', 'alice/web']);
    expect(repos[0].isPrivate).toBe(true);
  });

  it('refuses to link an installation to a user who does not own it (forged installation_id)', async () => {
    const res = await request(app)
      .get('/api/install/callback?installation_id=55&setup_action=install')
      .set('Cookie', sessionFor(mallory));
    expect(res.headers.location).toBe('http://localhost:5173/dashboard?install=pending');
    expect(await Installation.countDocuments()).toBe(0);
    expect(await Repo.countDocuments()).toBe(0);
  });

  it('does not let another user take over an already-linked installation', async () => {
    await Installation.create({
      installationId: 55,
      accountId: 100,
      accountLogin: 'alice',
      accountType: 'User',
      userId: alice._id,
    });
    githubApp.getInstallation.mockResolvedValueOnce({
      id: 55,
      account: { id: 666, login: 'mallory', type: 'User' },
    });
    await request(app)
      .get('/api/install/callback?installation_id=55')
      .set('Cookie', sessionFor(mallory));
    const inst = await Installation.findOne({ installationId: 55 }).lean();
    expect(String(inst.userId)).toBe(String(alice._id));
  });

  it('links an org installation for the user recorded as installer', async () => {
    githubApp = fakeGitHubApp({ account: { id: 900, login: 'acme', type: 'Organization' } });
    app = buildTestApp({}, { githubApp, users: mongoUserRepo });
    await Installation.create({
      installationId: 77,
      accountId: 900,
      accountLogin: 'acme',
      accountType: 'Organization',
      installerGithubId: 100,
    });
    const res = await request(app)
      .get('/api/install/callback?installation_id=77')
      .set('Cookie', sessionFor(alice));
    expect(res.headers.location).toContain('install=success');
  });

  it('redirects to login when there is no session', async () => {
    const res = await request(app).get('/api/install/callback?installation_id=55');
    expect(res.headers.location).toBe('http://localhost:5173/login?login=required');
  });

  it('returns 503 when the GitHub App is not configured', async () => {
    const unconfigured = buildTestApp({}, { githubApp: null, users: mongoUserRepo });
    const res = await request(unconfigured)
      .get('/api/install/url')
      .set('Cookie', sessionFor(alice));
    expect(res.status).toBe(503);
  });
});

describe('repos and analyses REST', () => {
  let alice;
  let mallory;
  let repo;
  let analysis;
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
    repo = await Repo.create({ githubRepoId: 1, fullName: 'alice/api', installationId: 55 });
    await Repo.create({
      githubRepoId: 2,
      fullName: 'alice/old',
      installationId: 55,
      active: false,
    });
    analysis = await Analysis.create({
      repoId: repo._id,
      prNumber: 3,
      prTitle: 'Add login',
      headSha: SHA('a'),
      baseSha: SHA('b'),
      status: 'completed',
      riskScore: 40,
      riskBreakdown: { hotspot: 12, churn: 4, testGap: 20, staticSeverity: 4, size: 0 },
      riskReasons: ['1 source file changed with no test changes'],
      riskHistory: 'ok',
    });
    await Analysis.create({
      repoId: repo._id,
      prNumber: 4,
      headSha: SHA('c'),
      baseSha: SHA('b'),
      riskScore: 60,
    });
    app = buildTestApp({}, { users: mongoUserRepo });
  });

  it('lists only active repos of the user with stats', async () => {
    const res = await request(app).get('/api/repos').set('Cookie', sessionFor(alice));
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      fullName: 'alice/api',
      analysesCount: 2,
      avgRisk: 50,
      lastAnalysis: { prNumber: 4, status: 'queued' },
    });
  });

  it("returns nothing for another user's repos", async () => {
    const res = await request(app).get('/api/repos').set('Cookie', sessionFor(mallory));
    expect(res.body.items).toEqual([]);
  });

  it('paginates analyses of an owned repo', async () => {
    const res = await request(app)
      .get(`/api/repos/${repo._id}/analyses?page=1`)
      .set('Cookie', sessionFor(alice));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((a) => a.prNumber)).toEqual([4, 3]);
  });

  it('hides other users repos and analyses with 404 (no IDOR)', async () => {
    const r1 = await request(app)
      .get(`/api/repos/${repo._id}/analyses`)
      .set('Cookie', sessionFor(mallory));
    const r2 = await request(app)
      .get(`/api/analyses/${analysis._id}`)
      .set('Cookie', sessionFor(mallory));
    expect(r1.status).toBe(404);
    expect(r2.status).toBe(404);
  });

  it('returns analysis detail for the owner', async () => {
    const res = await request(app)
      .get(`/api/analyses/${analysis._id}`)
      .set('Cookie', sessionFor(alice));
    expect(res.status).toBe(200);
    expect(res.body.analysis).toMatchObject({
      prNumber: 3,
      status: 'completed',
      riskScore: 40,
      riskBreakdown: { hotspot: 12, churn: 4, testGap: 20, staticSeverity: 4, size: 0 },
      riskReasons: ['1 source file changed with no test changes'],
      riskHistory: 'ok',
    });
    expect(res.body.issues).toEqual([]);
    expect(res.body.fixes).toEqual([]);
  });

  it('returns the analysis fixes (Day 8)', async () => {
    await Fix.create({
      analysisId: analysis._id,
      repoId: repo._id,
      fingerprint: 'f'.repeat(40),
      title: 'Off-by-one',
      file: 'src/cart.js',
      status: 'verified',
      patch: '--- a/src/cart.js',
      prNumber: 12,
      prUrl: 'https://github.com/o/r/pull/12',
      branch: 'faultline/fix-3-abcdef0',
    });
    await Fix.create({
      analysisId: analysis._id,
      repoId: repo._id,
      fingerprint: 'e'.repeat(40),
      status: 'failed',
      reason: 'tests failed (exit 1)',
      prUrl: 'javascript:alert(1)',
    });
    const res = await request(app)
      .get(`/api/analyses/${analysis._id}`)
      .set('Cookie', sessionFor(alice));
    expect(res.body.fixes).toHaveLength(2);
    expect(res.body.fixes[0]).toMatchObject({
      status: 'verified',
      title: 'Off-by-one',
      prNumber: 12,
      prUrl: 'https://github.com/o/r/pull/12',
    });
    expect(res.body.fixes[1]).toMatchObject({ status: 'failed', prUrl: null });
  });

  it('returns the analysis issues sorted by severity', async () => {
    const base = {
      analysisId: analysis._id,
      repoId: repo._id,
      file: 'src/a.js',
      lineEnd: 1,
      category: 'bug',
      confidence: 1,
    };
    await Issue.create([
      {
        ...base,
        source: 'eslint',
        severity: 'low',
        lineStart: 1,
        title: 'low',
        fingerprint: SHA('1'),
      },
      {
        ...base,
        source: 'gitleaks',
        severity: 'critical',
        category: 'secret',
        lineStart: 9,
        title: 'secret',
        fingerprint: SHA('2'),
      },
    ]);
    const res = await request(app)
      .get(`/api/analyses/${analysis._id}`)
      .set('Cookie', sessionFor(alice));
    expect(res.body.issues.map((i) => [i.severity, i.lineStart])).toEqual([
      ['critical', 9],
      ['low', 1],
    ]);
    expect(res.body.issues[0]).toMatchObject({ source: 'gitleaks', file: 'src/a.js' });
  });

  it('rejects malformed ids and pages with 400', async () => {
    const bad = await request(app)
      .get('/api/repos/not-an-id/analyses')
      .set('Cookie', sessionFor(alice));
    const badPage = await request(app)
      .get(`/api/repos/${repo._id}/analyses?page=-1`)
      .set('Cookie', sessionFor(alice));
    expect(bad.status).toBe(400);
    expect(badPage.status).toBe(400);
  });

  it('requires authentication', async () => {
    expect((await request(app).get('/api/repos')).status).toBe(401);
  });
});
