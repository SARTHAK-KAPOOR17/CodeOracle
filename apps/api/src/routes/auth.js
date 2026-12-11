import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/errors.js';
import {
  SESSION_COOKIE,
  STATE_COOKIE,
  clearCookieOptions,
  sessionCookieOptions,
  signSession,
  stateCookieOptions,
} from '../lib/session.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { toPublicUser } from '../models/User.js';

const callbackQuery = z.object({
  code: z.string().min(1).max(512),
  state: z.string().regex(/^[0-9a-f]{64}$/),
});

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function authRouter({ config, githubOAuth, users }) {
  const router = Router();
  const redirectUri = new URL('/api/auth/github/callback', config.API_URL).toString();
  const webUrl = (path) => new URL(path, config.WEB_URL).toString();

  const ensureConfigured = (_req, _res, next) =>
    githubOAuth ? next() : next(new HttpError(503, 'GitHub login is not configured'));

  router.get('/auth/github', ensureConfigured, (_req, res) => {
    const state = randomBytes(32).toString('hex');
    res.cookie(STATE_COOKIE, state, stateCookieOptions(config));
    res.redirect(302, githubOAuth.authorizeUrl({ redirectUri, state }));
  });

  router.get('/auth/github/callback', ensureConfigured, async (req, res) => {
    const expectedState = req.cookies?.[STATE_COOKIE];
    res.clearCookie(STATE_COOKIE, clearCookieOptions(stateCookieOptions(config)));

    const parsed = callbackQuery.safeParse(req.query);
    if (!parsed.success || !expectedState || !safeEqual(parsed.data.state, expectedState)) {
      req.log.warn('oauth callback rejected: missing or mismatched state');
      return res.redirect(302, webUrl('/?login=failed'));
    }

    try {
      const accessToken = await githubOAuth.exchangeCode({ code: parsed.data.code, redirectUri });
      const profile = await githubOAuth.fetchUser(accessToken);
      const user = await users.upsertFromGitHub(profile);
      res.cookie(
        SESSION_COOKIE,
        signSession(user._id, config.JWT_SECRET),
        sessionCookieOptions(config),
      );
      req.log.info({ userId: String(user._id), login: user.login }, 'user logged in');
      return res.redirect(302, webUrl('/auth/callback'));
    } catch (err) {
      req.log.error({ err: { name: err.name, message: err.message } }, 'oauth callback failed');
      return res.redirect(302, webUrl('/?login=failed'));
    }
  });

  router.post('/auth/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE, clearCookieOptions(sessionCookieOptions(config)));
    res.status(204).end();
  });

  router.get('/me', requireAuth(config), async (req, res) => {
    const user = await users.findById(req.userId);
    if (!user) throw new HttpError(401, 'Not authenticated');
    res.json(toPublicUser(user));
  });

  return router;
}
