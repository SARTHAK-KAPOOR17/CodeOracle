import { LEGAL_VERSION } from '@faultline/shared/privacy';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '@faultline/shared/models';
import { memoryRateStore } from '@faultline/shared/rateLimit';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { hashPassword, verifyPassword } from '../src/lib/password.js';
import { createSecretBox } from '../src/lib/secretBox.js';
import { SESSION_COOKIE, signSession } from '../src/lib/session.js';
import {
  base32Encode,
  currentStep,
  generateTotpSecret,
  otpauthUrl,
  totpAt,
  verifyTotp,
} from '../src/lib/totp.js';
import { STATE_COOKIE } from '../src/lib/session.js';
import { buildTestApp, TEST_ENV } from './helpers.js';

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

const PASSWORD = 'correct horse battery';
const sessionOf = (res) =>
  (res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.split(';')[0];

/** A browser: keeps the session cookie between requests. */
function browser(app) {
  let cookie;
  const send = async (method, path, body) => {
    let req = request(app)[method](path);
    if (cookie) req = req.set('Cookie', cookie);
    const res = await (body ? req.send(body) : req);
    cookie = sessionOf(res) ?? cookie;
    return res;
  };
  return {
    get: (path) => send('get', path),
    post: (path, body = {}) => send('post', path, body),
    setCookie: (c) => {
      cookie = c;
    },
  };
}

const codeNow = (secret, offset = 0) => totpAt(secret, currentStep() + offset);

async function signUpAndEnroll(app, email = 'dev@example.com') {
  const b = browser(app);
  expect(
    (await b.post('/api/auth/signup', { email, password: PASSWORD, acceptTerms: true })).status,
  ).toBe(201);
  const setup = await b.post('/api/auth/2fa/setup');
  const enabled = await b.post('/api/auth/2fa/enable', { code: codeNow(setup.body.secret) });
  expect(enabled.status).toBe(200);
  return { b, secret: setup.body.secret, recoveryCodes: enabled.body.recoveryCodes };
}

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC test vector', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    // RFC 6238 Appendix B, T = 59 s: 94287082 (8 digits) -> 287082 with 6 digits.
    expect(totpAt(secret, 1)).toBe('287082');
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
  });

  it('accepts ±1 step of clock drift, refuses older codes and replays', () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const step = currentStep(now);
    expect(verifyTotp(secret, totpAt(secret, step), { nowMs: now })).toBe(step);
    expect(verifyTotp(secret, totpAt(secret, step - 1), { nowMs: now })).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step - 3), { nowMs: now })).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, step), { nowMs: now, afterStep: step })).toBeNull();
    expect(verifyTotp(secret, 'abcdef')).toBeNull();
  });

  it('builds an otpauth URL authenticator apps understand', () => {
    const url = otpauthUrl({ secret: 'ABC', account: 'dev@example.com' });
    expect(url).toMatch(
      /^otpauth:\/\/totp\/Faultline%3Adev%40example\.com\?secret=ABC&issuer=Faultline/,
    );
  });
});

describe('password + secret helpers', () => {
  it('hashes with scrypt and a random salt', async () => {
    const a = await hashPassword(PASSWORD);
    const b = await hashPassword(PASSWORD);
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword(PASSWORD, a)).toBe(true);
    expect(await verifyPassword('wrong password!!', a)).toBe(false);
    expect(await verifyPassword(PASSWORD, 'garbage')).toBe(false);
  });

  it('seals TOTP secrets so the database never holds them in clear', () => {
    const box = createSecretBox('k'.repeat(32));
    const sealed = box.seal('JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.open(sealed)).toBe('JBSWY3DPEHPK3PXP');
    const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'B' : 'A') + '=';
    expect(() => box.open(tampered)).toThrow();
    expect(() =>
      createSecretBox('k'.repeat(32)).open(createSecretBox('z'.repeat(32)).seal('x')),
    ).toThrow();
  });
});

describe('email accounts with required 2FA', () => {
  let app;
  beforeEach(() => {
    app = buildTestApp({}, { rateLimitStore: memoryRateStore() });
  });

  it('sign-up -> 2FA setup -> enable gives recovery codes and a full session', async () => {
    const b = browser(app);
    const signup = await b.post('/api/auth/signup', {
      email: 'Dev@Example.com',
      password: PASSWORD,
      acceptTerms: true,
    });
    expect(signup.status).toBe(201);
    expect(signup.body).toEqual({ next: 'setup' });

    // Half signed in: the dashboard API stays closed.
    expect((await b.get('/api/repos')).status).toBe(401);
    expect((await b.get('/api/me')).body.twoFactor).toEqual({ enabled: false, verified: false });

    const setup = await b.post('/api/auth/2fa/setup');
    expect(setup.status).toBe(200);
    expect(setup.body.qrSvg).toMatch(/^<svg/);
    expect(setup.body.otpauthUrl).toContain(`secret=${setup.body.secret}`);
    expect(setup.body.periodSec).toBe(30);

    const wrong = await b.post('/api/auth/2fa/enable', { code: '000000' });
    expect(wrong.status).toBe(400);

    const enabled = await b.post('/api/auth/2fa/enable', { code: codeNow(setup.body.secret) });
    expect(enabled.status).toBe(200);
    expect(enabled.body.recoveryCodes).toHaveLength(10);
    expect(enabled.body.recoveryCodes[0]).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    expect((await b.get('/api/repos')).status).toBe(200);

    const me = (await b.get('/api/me')).body;
    expect(me).toMatchObject({
      email: 'dev@example.com',
      login: 'dev',
      hasPassword: true,
      hasGitHub: false,
      twoFactor: { enabled: true, verified: true, recoveryCodesLeft: 10 },
    });

    // Stored safely: hashed password, sealed secret, hashed recovery codes.
    const stored = await User.findOne().lean();
    expect(stored.passwordHash).not.toContain(PASSWORD);
    expect(stored.totpSecret).not.toContain(setup.body.secret);
    expect(stored.totpPendingSecret).toBeUndefined();
    expect(stored.recoveryCodeHashes).not.toContain(enabled.body.recoveryCodes[0]);

    // Setup cannot be restarted once 2FA is on (no silent secret swap).
    expect((await b.post('/api/auth/2fa/setup')).status).toBe(409);
  });

  it('rejects weak passwords, duplicates and non-JSON bodies', async () => {
    const b = browser(app);
    const weak = await b.post('/api/auth/signup', { email: 'a@b.co', password: 'short' });
    expect(weak.status).toBe(400);
    const containsName = await b.post('/api/auth/signup', {
      email: 'alexander@b.co',
      password: 'alexander-is-great',
      acceptTerms: true,
    });
    expect(containsName.body.details[0].message).toBe(
      'The password must not contain your email name',
    );
    await signUpAndEnroll(app, 'taken@example.com');
    const dup = await browser(app).post('/api/auth/signup', {
      email: 'TAKEN@example.com',
      password: PASSWORD,
      acceptTerms: true,
    });
    expect(dup.status).toBe(409);
    const form = await request(app)
      .post('/api/auth/login')
      .type('form')
      .send({ email: 'taken@example.com', password: PASSWORD });
    expect(form.status).toBe(415);
  });

  it('sign-in needs the password and then a current code, each code works once', async () => {
    const { secret } = await signUpAndEnroll(app);
    const b = browser(app);
    const bad = await b.post('/api/auth/login', {
      email: 'dev@example.com',
      password: 'nope nope nope',
    });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBe('Incorrect email or password');
    const unknown = await b.post('/api/auth/login', {
      email: 'nobody@example.com',
      password: PASSWORD,
    });
    expect(unknown.body.error).toBe('Incorrect email or password'); // no account enumeration

    const ok = await b.post('/api/auth/login', { email: 'dev@example.com', password: PASSWORD });
    expect(ok.body).toEqual({ next: 'verify' });
    expect((await b.get('/api/repos')).status).toBe(401);

    // The code used at enrollment (same 30 s window) cannot be replayed.
    const replay = await b.post('/api/auth/2fa/verify', { code: codeNow(secret) });
    const next = await b.post('/api/auth/2fa/verify', { code: codeNow(secret, 1) });
    expect([replay.status, next.status]).toEqual([401, 200]);
    expect((await b.get('/api/repos')).status).toBe(200);

    const again = browser(app);
    await again.post('/api/auth/login', { email: 'dev@example.com', password: PASSWORD });
    expect((await again.post('/api/auth/2fa/verify', { code: codeNow(secret, 1) })).status).toBe(
      401,
    );
  });

  it('a recovery code signs in exactly once', async () => {
    const { recoveryCodes } = await signUpAndEnroll(app);
    const use = async () => {
      const b = browser(app);
      await b.post('/api/auth/login', { email: 'dev@example.com', password: PASSWORD });
      return b.post('/api/auth/2fa/verify', { recoveryCode: recoveryCodes[3].toUpperCase() });
    };
    const first = await use();
    expect(first.status).toBe(200);
    expect(first.body.recoveryCodesLeft).toBe(9);
    expect((await use()).status).toBe(401);
  });

  it('locks out after 5 wrong codes and 10 wrong passwords (15 min)', async () => {
    await signUpAndEnroll(app);
    const b = browser(app);
    await b.post('/api/auth/login', { email: 'dev@example.com', password: PASSWORD });
    for (let i = 0; i < 5; i += 1) {
      expect((await b.post('/api/auth/2fa/verify', { code: '000000' })).status).toBe(401);
    }
    expect((await b.post('/api/auth/2fa/verify', { code: '000000' })).status).toBe(429);

    const c = browser(app);
    for (let i = 0; i < 10; i += 1) {
      await c.post('/api/auth/login', { email: 'dev@example.com', password: 'wrong password!' });
    }
    const locked = await c.post('/api/auth/login', {
      email: 'dev@example.com',
      password: PASSWORD,
    });
    expect(locked.status).toBe(429);
  });

  it('fails closed when the attempt counter is unavailable', async () => {
    const broken = {
      hit: async () => {
        throw new Error('redis down');
      },
      peek: async () => {
        throw new Error('redis down');
      },
    };
    const down = buildTestApp({}, { rateLimitStore: broken });
    const res = await browser(down).post('/api/auth/login', {
      email: 'dev@example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(503);
  });

  it('sessions from before 2FA count as half signed in', async () => {
    const user = await User.create({ githubId: 7, login: 'old', termsVersion: LEGAL_VERSION });
    const legacy = await request(app)
      .get('/api/repos')
      .set('Cookie', `${SESSION_COOKIE}=${signSession(user._id, TEST_ENV.JWT_SECRET)}`);
    expect(legacy.status).toBe(401);
  });

  it('regenerating recovery codes needs a current code and replaces the old ones', async () => {
    const { b, secret, recoveryCodes } = await signUpAndEnroll(app);
    expect((await b.post('/api/auth/2fa/recovery-codes', { code: '000000' })).status).toBe(401);
    const fresh = await b.post('/api/auth/2fa/recovery-codes', { code: codeNow(secret, 1) });
    expect(fresh.body.recoveryCodes).toHaveLength(10);
    const login = browser(app);
    await login.post('/api/auth/login', { email: 'dev@example.com', password: PASSWORD });
    const old = await login.post('/api/auth/2fa/verify', { recoveryCode: recoveryCodes[0] });
    expect(old.status).toBe(401);
  });
});

describe('GitHub sign-in and linking with 2FA', () => {
  const STATE = 'a'.repeat(64);
  const github = () => ({
    authorizeUrl: ({ state }) => `https://github.com/login/oauth/authorize?state=${state}`,
    exchangeCode: vi.fn(async () => 'gho_x'),
    fetchUser: vi.fn(async () => ({ githubId: 42, login: 'octocat', avatarUrl: 'https://a/b' })),
  });

  it('first GitHub sign-in creates the account and asks for 2FA setup', async () => {
    const app = buildTestApp({}, { githubOAuth: github() });
    const res = await request(app)
      .get(`/api/auth/github/callback?code=c&state=${STATE}`)
      .set('Cookie', `${STATE_COOKIE}=${STATE}`);
    expect(res.headers.location).toBe('http://localhost:5173/auth/callback');
    const b = browser(app);
    b.setCookie(sessionOf(res));
    expect((await b.get('/api/me')).body).toMatchObject({
      login: 'octocat',
      hasGitHub: true,
      twoFactor: { enabled: false, verified: false },
    });
    expect((await b.get('/api/repos')).status).toBe(401);
  });

  it('links GitHub to a signed-in email account, never to someone else', async () => {
    const app = buildTestApp({}, { githubOAuth: github() });
    const { b } = await signUpAndEnroll(app);
    const start = await b.get('/api/auth/github?intent=link');
    const stateCookie = start.headers['set-cookie'].find((c) => c.startsWith(STATE_COOKIE));
    const state = decodeURIComponent(stateCookie.split(';')[0].split('=')[1]);
    expect(state).toMatch(/^[0-9a-f]{64}:link$/);
    const session = (await User.findOne({ localEmail: 'dev@example.com' }).lean())._id;
    const full = `${SESSION_COOKIE}=${signSession(session, TEST_ENV.JWT_SECRET, { mfa: true })}`;
    const linked = await request(app)
      .get(`/api/auth/github/callback?code=c&state=${state.split(':')[0]}`)
      .set('Cookie', `${STATE_COOKIE}=${encodeURIComponent(state)}; ${full}`);
    expect(linked.headers.location).toBe('http://localhost:5173/settings?github=linked');
    expect((await User.findById(session).lean()).githubId).toBe(42);

    // A second email account cannot take the same GitHub identity.
    const other = await signUpAndEnroll(app, 'other@example.com');
    const otherId = (await User.findOne({ localEmail: 'other@example.com' }).lean())._id;
    const taken = await request(app)
      .get(`/api/auth/github/callback?code=c&state=${STATE}`)
      .set(
        'Cookie',
        `${STATE_COOKIE}=${STATE}%3Alink; ${SESSION_COOKIE}=${signSession(otherId, TEST_ENV.JWT_SECRET, { mfa: true })}`,
      );
    expect(taken.headers.location).toBe('http://localhost:5173/settings?github=taken');
    expect(other).toBeTruthy();
  });

  it('a half-signed-in session cannot link GitHub', async () => {
    const app = buildTestApp({}, { githubOAuth: github() });
    const user = await User.create({
      localEmail: 'x@example.com',
      login: 'x',
      termsVersion: LEGAL_VERSION,
    });
    const res = await request(app)
      .get(`/api/auth/github/callback?code=c&state=${STATE}`)
      .set(
        'Cookie',
        `${STATE_COOKIE}=${STATE}%3Alink; ${SESSION_COOKIE}=${signSession(user._id, TEST_ENV.JWT_SECRET)}`,
      );
    expect(res.headers.location).toBe('http://localhost:5173/login?login=required');
    expect((await User.findById(user._id).lean()).githubId).toBeUndefined();
  });
});
