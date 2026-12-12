import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Analysis, Fix, Installation, Issue, Repo, User, mongoose } from '@faultline/shared/models';
import { LEGAL_VERSION, purgeExpiredData } from '@faultline/shared/privacy';
import { memoryRateStore } from '@faultline/shared/rateLimit';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { createSecretBox } from '../src/lib/secretBox.js';
import { SESSION_COOKIE, signSession } from '../src/lib/session.js';
import { currentStep, generateTotpSecret, totpAt } from '../src/lib/totp.js';
import { seedDemo } from '../src/services/demoSeed.js';
import { buildTestApp, TEST_ENV } from './helpers.js';

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(async () => {
  await clearTestMongo();
  // No Mongoose model for the analyzer's chunks collection, so clear it here.
  await mongoose.connection.db.collection('codechunks').deleteMany({});
});

const DAY = 24 * 60 * 60 * 1000;
const box = createSecretBox(TEST_ENV.JWT_SECRET);
const cookieFor = (user) =>
  `${SESSION_COOKIE}=${signSession(user._id, TEST_ENV.JWT_SECRET, { mfa: true })}`;

async function userWithRepo({ termsVersion = LEGAL_VERSION, githubId = 100 } = {}) {
  const secret = generateTotpSecret();
  const user = await User.create({
    githubId,
    login: `u${githubId}`,
    termsVersion,
    totpSecret: box.seal(secret),
    totpEnabledAt: new Date(),
    passwordHash: 'scrypt$secret-hash',
    recoveryCodeHashes: ['h1'],
  });
  await Installation.create({
    installationId: githubId,
    accountId: githubId,
    accountLogin: `u${githubId}`,
    accountType: 'User',
    userId: user._id,
  });
  const repo = await Repo.create({
    githubRepoId: githubId * 10,
    fullName: `u${githubId}/app`,
    installationId: githubId,
  });
  const analysis = await Analysis.create({
    repoId: repo._id,
    prNumber: 1,
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    status: 'completed',
  });
  await Issue.create({
    analysisId: analysis._id,
    repoId: repo._id,
    source: 'llm',
    severity: 'high',
    category: 'bug',
    title: 'Off by one',
    file: 'a.js',
    lineStart: 1,
    lineEnd: 1,
    fingerprint: 'f1',
  });
  await mongoose.connection.db
    .collection('codechunks')
    .insertOne({ repoId: repo._id, sha: 'a', text: 'const secret = 1' });
  return { user, repo, analysis, secret };
}

describe('terms acceptance', () => {
  let app;
  beforeEach(() => {
    app = buildTestApp({}, { rateLimitStore: memoryRateStore() });
  });

  it('sign-up requires accepting the terms and records the version', async () => {
    const body = { email: 'dev@example.com', password: 'correct horse battery' };
    const refused = await request(app).post('/api/auth/signup').send(body);
    expect(refused.status).toBe(400);
    expect(refused.body.details[0].message).toMatch(/Accept the Terms of Service/);
    expect(await User.countDocuments()).toBe(0);

    const ok = await request(app)
      .post('/api/auth/signup')
      .send({ ...body, acceptTerms: true });
    expect(ok.status).toBe(201);
    const user = await User.findOne({ localEmail: 'dev@example.com' }).lean();
    expect(user.termsVersion).toBe(LEGAL_VERSION);
    expect(user.termsAcceptedAt).toBeInstanceOf(Date);
  });

  it('blocks the dashboard API until the current terms are accepted, then records it', async () => {
    const { user } = await userWithRepo({ termsVersion: '2020-01-01' });
    const cookie = cookieFor(user);

    const blocked = await request(app).get('/api/repos').set('Cookie', cookie);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('terms_required');
    expect((await request(app).get('/api/stats/overview').set('Cookie', cookie)).status).toBe(403);
    const me = await request(app).get('/api/me').set('Cookie', cookie);
    expect(me.body.terms).toMatchObject({ version: LEGAL_VERSION, accepted: false });

    const stale = await request(app)
      .post('/api/auth/terms/accept')
      .set('Cookie', cookie)
      .send({ accept: true, version: '2020-01-01' });
    expect(stale.status).toBe(400);

    const accepted = await request(app)
      .post('/api/auth/terms/accept')
      .set('Cookie', cookie)
      .send({ accept: true, version: LEGAL_VERSION });
    expect(accepted.status).toBe(200);
    expect((await User.findById(user._id).lean()).termsVersion).toBe(LEGAL_VERSION);
    expect((await request(app).get('/api/repos').set('Cookie', cookie)).status).toBe(200);
  });
});

describe('data access and deletion', () => {
  it('exports the user data without secrets, even before accepting new terms', async () => {
    const app = buildTestApp({}, { rateLimitStore: memoryRateStore() });
    const { user } = await userWithRepo({ termsVersion: 'old' });
    const res = await request(app).get('/api/account/export').set('Cookie', cookieFor(user));
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment/);
    expect(res.body.account).toMatchObject({ login: 'u100', hasPassword: true });
    expect(res.body.repos).toHaveLength(1);
    expect(res.body.analyses).toHaveLength(1);
    expect(res.body.issues[0].title).toBe('Off by one');
    const text = JSON.stringify(res.body);
    for (const secret of ['scrypt$secret-hash', 'totpSecret', 'recoveryCodeHashes', 'h1"']) {
      expect(text).not.toContain(secret);
    }
    expect((await request(app).get('/api/account/export')).status).toBe(401);
  });

  it('deletes the account and all its data after a 2FA code, uninstalling the App first', async () => {
    const githubApp = { deleteInstallation: vi.fn(async () => 'deleted') };
    const app = buildTestApp({}, { rateLimitStore: memoryRateStore(), githubApp });
    const { user, secret } = await userWithRepo();
    const other = await userWithRepo({ githubId: 200 });
    await seedDemo();
    const cookie = cookieFor(user);

    const noConfirm = await request(app)
      .post('/api/account/delete')
      .set('Cookie', cookie)
      .send({ code: totpAt(secret, currentStep()), confirm: 'yes' });
    expect(noConfirm.status).toBe(400);
    const wrong = await request(app)
      .post('/api/account/delete')
      .set('Cookie', cookie)
      .send({ code: '000000', confirm: 'DELETE' });
    expect(wrong.status).toBe(401);
    expect(await User.countDocuments({ _id: user._id })).toBe(1);

    const ok = await request(app)
      .post('/api/account/delete')
      .set('Cookie', cookie)
      .send({ code: totpAt(secret, currentStep()), confirm: 'DELETE' });
    expect(ok.status).toBe(204);
    expect(githubApp.deleteInstallation).toHaveBeenCalledWith(100);
    expect(await User.countDocuments({ _id: user._id })).toBe(0);
    expect(await Installation.countDocuments({ installationId: 100 })).toBe(0);
    expect(await Repo.countDocuments({ installationId: 100 })).toBe(0);
    expect(await Analysis.countDocuments({ repoId: { $ne: other.repo._id } })).toBe(5); // demo
    expect(await mongoose.connection.db.collection('codechunks').countDocuments()).toBe(1);
    // The other user and the demo are untouched.
    expect(await User.countDocuments({ _id: other.user._id })).toBe(1);
    expect(await Repo.countDocuments({ demo: true })).toBe(1);
  });

  it('keeps everything if the App cannot be uninstalled on GitHub', async () => {
    const githubApp = {
      deleteInstallation: vi.fn(async () => {
        throw Object.assign(new Error('boom'), { status: 500 });
      }),
    };
    const app = buildTestApp({}, { rateLimitStore: memoryRateStore(), githubApp });
    const { user, secret } = await userWithRepo();
    const res = await request(app)
      .post('/api/account/delete')
      .set('Cookie', cookieFor(user))
      .send({ code: totpAt(secret, currentStep()), confirm: 'DELETE' });
    expect(res.status).toBe(500);
    expect(await User.countDocuments()).toBe(1);
    expect(await Repo.countDocuments()).toBe(1);
  });
});

describe('retention', () => {
  it('purges old analyses and long-inactive repos, never the demo', async () => {
    const now = new Date();
    const { repo, analysis } = await userWithRepo();
    // Raw update: Mongoose never lets an update change createdAt.
    await Analysis.collection.updateOne(
      { _id: analysis._id },
      { $set: { createdAt: new Date(now - 200 * DAY) } },
    );
    const fresh = await Analysis.create({
      repoId: repo._id,
      prNumber: 2,
      headSha: 'c'.repeat(40),
      baseSha: 'b'.repeat(40),
    });
    const gone = await userWithRepo({ githubId: 300 });
    await Repo.updateOne(
      { _id: gone.repo._id },
      { active: false, deactivatedAt: new Date(now - 31 * DAY) },
    );
    const recent = await userWithRepo({ githubId: 400 });
    await Repo.updateOne(
      { _id: recent.repo._id },
      { active: false, deactivatedAt: new Date(now - 5 * DAY) },
    );
    await seedDemo({ now: new Date(now - 400 * DAY) });

    const result = await purgeExpiredData({ now, analysisDays: 180, inactiveRepoDays: 30 });
    expect(result).toEqual({ repos: 1, analyses: 2 });
    expect(await Analysis.exists({ _id: analysis._id })).toBeNull();
    expect(await Issue.countDocuments({ analysisId: analysis._id })).toBe(0);
    expect(await Analysis.exists({ _id: fresh._id })).not.toBeNull();
    expect(await Repo.exists({ _id: gone.repo._id })).toBeNull();
    expect(
      await mongoose.connection.db
        .collection('codechunks')
        .countDocuments({ repoId: gone.repo._id }),
    ).toBe(0);
    expect(await Repo.exists({ _id: recent.repo._id })).not.toBeNull();
    expect(
      await Analysis.countDocuments({ repoId: (await Repo.findOne({ demo: true }))._id }),
    ).toBe(5);
    expect(await Fix.countDocuments({ repoId: gone.repo._id })).toBe(0);
  });
});
