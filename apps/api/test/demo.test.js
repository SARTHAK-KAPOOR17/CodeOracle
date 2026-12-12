import { LEGAL_VERSION } from '@faultline/shared/privacy';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Analysis, Fix, Installation, Issue, Repo, User } from '@faultline/shared/models';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { SESSION_COOKIE, signSession } from '../src/lib/session.js';
import { DEMO_ANALYSES, seedDemo } from '../src/services/demoSeed.js';
import { buildTestApp, TEST_ENV } from './helpers.js';

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

describe('demo mode', () => {
  it('is a 404 until seeded', async () => {
    const res = await request(buildTestApp()).get('/api/demo');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('The demo is not set up');
  });

  it('seeds 5 completed analyses with issues and one verified fix, idempotently', async () => {
    const now = Date.UTC(2026, 11, 1);
    await seedDemo({ now });
    const again = await seedDemo({ now });

    expect(await Repo.countDocuments({ demo: true })).toBe(1);
    expect(await Analysis.countDocuments()).toBe(5);
    expect(again.issues).toBe(DEMO_ANALYSES.reduce((n, a) => n + a.issues.length, 0));
    expect(await Fix.countDocuments({ status: 'verified' })).toBe(1);
    const oldest = await Analysis.findOne({ prNumber: 38 }).lean();
    expect(oldest.createdAt.getTime()).toBe(now - 13 * 24 * 60 * 60 * 1000);
    // No fake links to GitHub anywhere in the sample data.
    expect(await Analysis.countDocuments({ prUrl: { $exists: true } })).toBe(0);
    expect(await Fix.countDocuments({ prUrl: { $exists: true } })).toBe(0);
  });

  it('serves the demo repo, analyses and stats without a session', async () => {
    await seedDemo();
    const res = await request(buildTestApp()).get('/api/demo');
    expect(res.status).toBe(200);
    expect(res.body.repo.fullName).toBe('faultline-demo/shop-api');
    expect(res.body.items.map((a) => a.prNumber)).toEqual([42, 41, 40, 39, 38]);
    expect(res.body.stats).toEqual({ analyses: 5, issues: 7, fixesVerified: 1, avgRisk: 48 });
  });

  it('serves one demo analysis with its issues (most severe first) and fix', async () => {
    await seedDemo();
    const app = buildTestApp();
    const { body } = await request(app).get('/api/demo');
    const pr41 = body.items.find((a) => a.prNumber === 41);
    const res = await request(app).get(`/api/demo/analyses/${pr41.id}`);
    expect(res.status).toBe(200);
    expect(res.body.issues.map((i) => i.severity)).toEqual(['high', 'low']);
    expect(res.body.fixes).toHaveLength(1);
    expect(res.body.fixes[0]).toMatchObject({ status: 'verified', file: 'src/orders/total.js' });
    expect(res.body.fixes[0].issueId).toBe(res.body.issues[0].id);
  });

  it('never reads a real analysis through the demo route', async () => {
    await seedDemo();
    const real = await Repo.create({ githubRepoId: 7, fullName: 'alice/api', installationId: 55 });
    const analysis = await Analysis.create({
      repoId: real._id,
      prNumber: 1,
      headSha: 'a'.repeat(40),
      baseSha: 'b'.repeat(40),
      status: 'completed',
    });
    const app = buildTestApp();
    expect((await request(app).get(`/api/demo/analyses/${analysis._id}`)).status).toBe(404);
    expect((await request(app).get('/api/demo/analyses/not-an-id')).status).toBe(400);
  });

  it('never shows the demo repo in a signed-in user list, even with installation 0', async () => {
    await seedDemo();
    const user = await User.create({ githubId: 1, login: 'eve', termsVersion: LEGAL_VERSION });
    await Installation.create({
      installationId: 0,
      accountId: 1,
      accountLogin: 'eve',
      accountType: 'User',
      userId: user._id,
    });
    const cookie = `${SESSION_COOKIE}=${signSession(user._id, TEST_ENV.JWT_SECRET, { mfa: true })}`;
    const app = buildTestApp();
    const list = await request(app).get('/api/repos').set('Cookie', cookie);
    expect(list.body.items).toEqual([]);
    const demo = await Repo.findOne({ demo: true }).lean();
    const detail = await request(app).get(`/api/repos/${demo._id}/analyses`).set('Cookie', cookie);
    expect(detail.status).toBe(404);
    expect(await Issue.countDocuments({ repoId: demo._id })).toBe(7);
  });
});
