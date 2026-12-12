import { LEGAL_VERSION } from '@faultline/shared/privacy';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE, STATE_COOKIE, signSession } from '../src/lib/session.js';
import { createGitHubOAuth } from '../src/services/githubOAuth.js';
import { buildTestApp, TEST_ENV } from './helpers.js';

const USER_ID = '65a1b2c3d4e5f60718293a4b';
const STATE = 'a'.repeat(64);

function fakeUsers() {
  const store = new Map();
  return {
    store,
    upsertFromGitHub: vi.fn(async (profile) => {
      const user = { _id: USER_ID, ...profile };
      store.set(USER_ID, user);
      return user;
    }),
    findById: vi.fn(async (id) => store.get(id) ?? null),
  };
}

function fakeGitHub() {
  return {
    authorizeUrl: ({ redirectUri, state }) =>
      `https://github.com/login/oauth/authorize?redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`,
    exchangeCode: vi.fn(async () => 'gho_test_token'),
    fetchUser: vi.fn(async () => ({
      githubId: 42,
      login: 'octocat',
      avatarUrl: 'https://avatars.githubusercontent.com/u/42',
      email: 'octo@example.com',
    })),
  };
}

const cookieNamed = (res, name) =>
  (res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${name}=`));

describe('GitHub OAuth', () => {
  let users;
  let github;
  let app;

  beforeEach(() => {
    users = fakeUsers();
    github = fakeGitHub();
    app = buildTestApp({}, { users, githubOAuth: github });
  });

  it('GET /api/auth/github redirects to GitHub with a random state cookie', async () => {
    const res = await request(app).get('/api/auth/github');
    expect(res.status).toBe(302);
    const cookie = cookieNamed(res, STATE_COOKIE);
    expect(cookie).toMatch(/HttpOnly/i);
    const state = cookie.split(';')[0].split('=')[1];
    expect(state).toMatch(/^[0-9a-f]{64}$/);
    expect(res.headers.location).toContain(`state=${state}`);
    expect(res.headers.location).toContain(
      encodeURIComponent('http://localhost:4000/api/auth/github/callback'),
    );
  });

  it('callback with valid state upserts the user and sets an httpOnly session cookie', async () => {
    const res = await request(app)
      .get(`/api/auth/github/callback?code=abc&state=${STATE}`)
      .set('Cookie', `${STATE_COOKIE}=${STATE}`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('http://localhost:5173/auth/callback');
    expect(github.exchangeCode).toHaveBeenCalledWith({
      code: 'abc',
      redirectUri: 'http://localhost:4000/api/auth/github/callback',
    });
    expect(github.fetchUser).toHaveBeenCalledWith('gho_test_token');
    expect(users.upsertFromGitHub).toHaveBeenCalledWith(
      expect.objectContaining({ githubId: 42, login: 'octocat' }),
    );
    const session = cookieNamed(res, SESSION_COOKIE);
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    // Only half signed in: a short session that reaches nothing but the 2FA routes.
    expect(session).toMatch(/Max-Age=600/);
    const token = session.split(';')[0].split('=')[1];
    const repos = await request(app).get('/api/repos').set('Cookie', `${SESSION_COOKIE}=${token}`);
    expect(repos.status).toBe(401);
    expect(repos.body.error).toBe('Two-factor authentication required');
    // the GitHub token must never reach the client
    expect(JSON.stringify(res.headers)).not.toContain('gho_test_token');
  });

  it('callback rejects a mismatched state (CSRF) without calling GitHub', async () => {
    const res = await request(app)
      .get(`/api/auth/github/callback?code=abc&state=${STATE}`)
      .set('Cookie', `${STATE_COOKIE}=${'b'.repeat(64)}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('http://localhost:5173/login?login=failed');
    expect(github.exchangeCode).not.toHaveBeenCalled();
    expect(cookieNamed(res, SESSION_COOKIE)).toBeUndefined();
  });

  it('callback rejects a missing state cookie', async () => {
    const res = await request(app).get(`/api/auth/github/callback?code=abc&state=${STATE}`);
    expect(res.headers.location).toBe('http://localhost:5173/login?login=failed');
    expect(github.exchangeCode).not.toHaveBeenCalled();
  });

  it('callback redirects with failure when GitHub errors', async () => {
    github.exchangeCode.mockRejectedValueOnce(new Error('bad_verification_code'));
    const res = await request(app)
      .get(`/api/auth/github/callback?code=abc&state=${STATE}`)
      .set('Cookie', `${STATE_COOKIE}=${STATE}`);
    expect(res.headers.location).toBe('http://localhost:5173/login?login=failed');
    expect(cookieNamed(res, SESSION_COOKIE)).toBeUndefined();
  });

  it('GET /api/me returns the profile for a valid session and 401 otherwise', async () => {
    users.store.set(USER_ID, {
      _id: USER_ID,
      githubId: 42,
      login: 'octocat',
      avatarUrl: 'https://a/b',
      totpEnabledAt: new Date(),
      recoveryCodeHashes: ['x', 'y'],
    });
    const token = signSession(USER_ID, TEST_ENV.JWT_SECRET, { mfa: true });

    const ok = await request(app).get('/api/me').set('Cookie', `${SESSION_COOKIE}=${token}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({
      id: USER_ID,
      login: 'octocat',
      avatarUrl: 'https://a/b',
      email: null,
      hasGitHub: true,
      hasPassword: false,
      terms: { version: LEGAL_VERSION, accepted: false, acceptedAt: null },
      twoFactor: { enabled: true, verified: true, recoveryCodesLeft: 2 },
    });

    const half = signSession(USER_ID, TEST_ENV.JWT_SECRET);
    const pending = await request(app).get('/api/me').set('Cookie', `${SESSION_COOKIE}=${half}`);
    expect(pending.body.twoFactor).toEqual({ enabled: true, verified: false });

    expect((await request(app).get('/api/me')).status).toBe(401);

    const forged = signSession(USER_ID, 'z'.repeat(32));
    const bad = await request(app).get('/api/me').set('Cookie', `${SESSION_COOKIE}=${forged}`);
    expect(bad.status).toBe(401);
  });

  it('POST /api/auth/logout clears the session cookie', async () => {
    const res = await request(app).post('/api/auth/logout');
    expect(res.status).toBe(204);
    expect(cookieNamed(res, SESSION_COOKIE)).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('returns 503 when GitHub OAuth is not configured', async () => {
    const unconfigured = buildTestApp({}, { users, githubOAuth: null });
    const res = await request(unconfigured).get('/api/auth/github');
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('GitHub login is not configured');
  });
});

describe('createGitHubOAuth', () => {
  it('rejects a GitHub error payload returned with status 200', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ error: 'bad_verification_code' }),
    }));
    const gh = createGitHubOAuth({ clientId: 'id', clientSecret: 'secret', fetchImpl });
    await expect(gh.exchangeCode({ code: 'x', redirectUri: 'http://r' })).rejects.toThrow(
      /no access token/,
    );
  });

  it('maps the GitHub user payload', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ id: 1, login: 'me', avatar_url: 'https://a/b', email: null }),
    }));
    const gh = createGitHubOAuth({ clientId: 'id', clientSecret: 'secret', fetchImpl });
    await expect(gh.fetchUser('t')).resolves.toEqual({
      githubId: 1,
      login: 'me',
      avatarUrl: 'https://a/b',
      email: undefined,
    });
  });
});
