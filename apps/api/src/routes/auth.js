import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { HttpError } from '../lib/errors.js';
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  burnPasswordCheck,
  hashPassword,
  verifyPassword,
} from '../lib/password.js';
import { LIMITS, rateLimit } from '../lib/rateLimit.js';
import { createSecretBox } from '../lib/secretBox.js';
import {
  SESSION_COOKIE,
  STATE_COOKIE,
  clearCookieOptions,
  sessionCookieOptions,
  signSession,
  stateCookieOptions,
  verifySession,
} from '../lib/session.js';
import {
  PERIOD_SEC,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  otpauthUrl,
  verifyTotp,
} from '../lib/totp.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { toPublicUser } from '../models/User.js';

const callbackQuery = z.object({
  code: z.string().min(1).max(512),
  state: z.string().regex(/^[0-9a-f]{64}$/),
});

const email = z.email('Enter a valid email address').max(254);
const loginBody = z.object({ email, password: z.string().min(1).max(PASSWORD_MAX) }).strict();
const signupBody = z
  .object({
    email,
    password: z
      .string()
      .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
      .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters`),
  })
  .strict()
  .refine((b) => !b.password.toLowerCase().includes(b.email.split('@')[0].toLowerCase()), {
    path: ['password'],
    message: 'The password must not contain your email name',
  });
const codeBody = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }).strict();
const verifyBody = z.union([
  codeBody,
  z.object({ recoveryCode: z.string().min(10).max(20) }).strict(),
]);

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// JSON only: a cross-site form cannot send it without a CORS preflight (CSRF guard).
function requireJson(req, _res, next) {
  return req.is('application/json')
    ? next()
    : next(new HttpError(415, 'Expected application/json'));
}

export function authRouter({ config, githubOAuth, users, rateLimitStore = null }) {
  const router = Router();
  const redirectUri = new URL('/api/auth/github/callback', config.API_URL).toString();
  const webUrl = (path) => new URL(path, config.WEB_URL).toString();
  const box = createSecretBox(config.TOTP_ENCRYPTION_KEY ?? config.JWT_SECRET);

  const ensureConfigured = (_req, _res, next) =>
    githubOAuth ? next() : next(new HttpError(503, 'GitHub login is not configured'));

  const setSession = (res, userId, mfa) =>
    res.cookie(SESSION_COOKIE, signSession(userId, config.JWT_SECRET, { mfa }), {
      ...sessionCookieOptions(config, { mfa }),
    });

  /**
   * Failed-attempt counters for passwords and codes. Unlike the request limiter these fail
   * closed: if Redis is down, nobody gets unlimited guesses.
   */
  async function ensureAttemptsLeft(key, { limit }) {
    if (!rateLimitStore) return;
    let used;
    try {
      used = await rateLimitStore.peek(key);
    } catch {
      throw new HttpError(503, 'Sign-in is temporarily unavailable. Please try again shortly.');
    }
    if (used >= limit) {
      throw new HttpError(429, 'Too many attempts. Please wait 15 minutes and try again.');
    }
  }
  async function countFailure(key, { windowSec }) {
    await rateLimitStore?.hit(key, windowSec).catch(() => {});
  }

  const nextStep = (user) => (user.totpEnabledAt ? 'verify' : 'setup');
  const perIp = rateLimit({ store: rateLimitStore, name: 'login', ...LIMITS.login });

  // ---- GitHub ----------------------------------------------------------------------------

  // ?intent=link (signed in, 2FA done): attach GitHub to the current account instead.
  router.get('/auth/github', ensureConfigured, (req, res) => {
    const state = randomBytes(32).toString('hex');
    const link = req.query.intent === 'link';
    res.cookie(STATE_COOKIE, link ? `${state}:link` : state, stateCookieOptions(config));
    res.redirect(302, githubOAuth.authorizeUrl({ redirectUri, state }));
  });

  router.get('/auth/github/callback', ensureConfigured, async (req, res) => {
    const [expectedState, intent] = String(req.cookies?.[STATE_COOKIE] ?? '').split(':');
    res.clearCookie(STATE_COOKIE, clearCookieOptions(stateCookieOptions(config)));

    const parsed = callbackQuery.safeParse(req.query);
    if (!parsed.success || !expectedState || !safeEqual(parsed.data.state, expectedState)) {
      req.log.warn('oauth callback rejected: missing or mismatched state');
      return res.redirect(
        302,
        webUrl(intent === 'link' ? '/settings?github=failed' : '/login?login=failed'),
      );
    }

    try {
      const accessToken = await githubOAuth.exchangeCode({ code: parsed.data.code, redirectUri });
      const profile = await githubOAuth.fetchUser(accessToken);

      if (intent === 'link') {
        const session = verifySession(req.cookies?.[SESSION_COOKIE], config.JWT_SECRET);
        if (!session?.mfa) return res.redirect(302, webUrl('/login?login=required'));
        const result = await users.linkGitHub(session.userId, profile);
        req.log.info({ userId: session.userId, result }, 'github link');
        return res.redirect(302, webUrl(`/settings?github=${result}`));
      }

      const user = await users.upsertFromGitHub(profile);
      setSession(res, user._id, false); // first factor done; the code comes next
      req.log.info({ userId: String(user._id) }, 'github sign-in, 2FA pending');
      return res.redirect(302, webUrl('/auth/callback'));
    } catch (err) {
      req.log.error({ err: { name: err.name, message: err.message } }, 'oauth callback failed');
      return res.redirect(302, webUrl('/login?login=failed'));
    }
  });

  // ---- Email + password ------------------------------------------------------------------

  router.post('/auth/signup', perIp, requireJson, async (req, res) => {
    const body = signupBody.parse(req.body);
    const user = await users.createLocal({
      email: body.email,
      passwordHash: await hashPassword(body.password),
    });
    if (!user)
      throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
    setSession(res, user._id, false);
    req.log.info({ userId: String(user._id) }, 'account created, 2FA setup pending');
    res.status(201).json({ next: 'setup' });
  });

  router.post('/auth/login', perIp, requireJson, async (req, res) => {
    const body = loginBody.parse(req.body);
    const key = `login-email:${body.email.toLowerCase()}`;
    await ensureAttemptsLeft(key, LIMITS.loginFailures);
    const user = await users.findByEmail(body.email);
    const ok = user?.passwordHash
      ? await verifyPassword(body.password, user.passwordHash)
      : await burnPasswordCheck(body.password);
    if (!ok) {
      await countFailure(key, LIMITS.loginFailures);
      req.log.warn('password sign-in failed');
      throw new HttpError(401, 'Incorrect email or password');
    }
    setSession(res, user._id, false);
    res.json({ next: nextStep(user) });
  });

  // ---- Two-factor (authenticator app) ----------------------------------------------------

  const pending = requireAuth(config, { allowPending: true });

  async function loadUser(req) {
    const user = await users.findById(req.userId);
    if (!user) throw new HttpError(401, 'Not authenticated');
    return user;
  }

  /** Start enrollment: a new secret as QR code + text. Only while 2FA is not on yet. */
  router.post('/auth/2fa/setup', pending, requireJson, async (req, res) => {
    const user = await loadUser(req);
    if (user.totpEnabledAt) throw new HttpError(409, 'Two-factor authentication is already set up');
    const secret = generateTotpSecret();
    await users.setPendingTotp(user._id, box.seal(secret));
    const url = otpauthUrl({ secret, account: user.localEmail ?? user.login });
    const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.json({ secret, otpauthUrl: url, qrSvg, periodSec: PERIOD_SEC });
  });

  /** Confirm enrollment with a first code: 2FA on, recovery codes shown once, signed in. */
  router.post('/auth/2fa/enable', pending, requireJson, async (req, res) => {
    const { code } = codeBody.parse(req.body);
    const key = `2fa:${req.userId}`;
    await ensureAttemptsLeft(key, LIMITS.twoFactorFailures);
    const user = await loadUser(req);
    if (user.totpEnabledAt) throw new HttpError(409, 'Two-factor authentication is already set up');
    if (!user.totpPendingSecret) throw new HttpError(400, 'Start the setup again');
    const sealedSecret = user.totpPendingSecret;
    const step = verifyTotp(box.open(sealedSecret), code);
    if (step === null) {
      await countFailure(key, LIMITS.twoFactorFailures);
      throw new HttpError(
        400,
        'That code did not match. Check the time on your phone and try again.',
      );
    }
    const recoveryCodes = generateRecoveryCodes();
    const enabled = await users.enableTotp(user._id, {
      sealedSecret,
      step,
      recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode),
    });
    if (!enabled) throw new HttpError(409, 'Two-factor authentication is already set up');
    setSession(res, user._id, true);
    req.log.info({ userId: String(user._id) }, '2FA enabled');
    res.json({ recoveryCodes });
  });

  /** Second factor at sign-in: a current code, or a one-time recovery code. */
  router.post('/auth/2fa/verify', pending, requireJson, async (req, res) => {
    const body = verifyBody.parse(req.body);
    const key = `2fa:${req.userId}`;
    await ensureAttemptsLeft(key, LIMITS.twoFactorFailures);
    const user = await loadUser(req);
    if (!user.totpEnabledAt) throw new HttpError(409, 'Set up two-factor authentication first');

    let ok = false;
    if ('code' in body) {
      const step = verifyTotp(box.open(user.totpSecret), body.code, {
        afterStep: user.totpLastStep ?? -1,
      });
      ok = step !== null && (await users.acceptTotpStep(user._id, step));
    } else {
      ok = await users.useRecoveryCode(user._id, hashRecoveryCode(body.recoveryCode));
    }
    if (!ok) {
      await countFailure(key, LIMITS.twoFactorFailures);
      req.log.warn({ userId: String(user._id) }, '2FA verification failed');
      throw new HttpError(401, 'That code did not work. Codes change every 30 seconds.');
    }
    setSession(res, user._id, true);
    req.log.info({ userId: String(user._id), recovery: !('code' in body) }, 'signed in with 2FA');
    const fresh = await users.findById(user._id);
    res.json({ recoveryCodesLeft: fresh?.recoveryCodeHashes?.length ?? 0 });
  });

  /** New recovery codes (the old ones stop working). Needs a current code. */
  router.post('/auth/2fa/recovery-codes', requireAuth(config), requireJson, async (req, res) => {
    const { code } = codeBody.parse(req.body);
    const key = `2fa:${req.userId}`;
    await ensureAttemptsLeft(key, LIMITS.twoFactorFailures);
    const user = await loadUser(req);
    const step = verifyTotp(box.open(user.totpSecret), code, {
      afterStep: user.totpLastStep ?? -1,
    });
    if (step === null || !(await users.acceptTotpStep(user._id, step))) {
      await countFailure(key, LIMITS.twoFactorFailures);
      throw new HttpError(401, 'That code did not work. Codes change every 30 seconds.');
    }
    const recoveryCodes = generateRecoveryCodes();
    await users.setRecoveryCodes(user._id, recoveryCodes.map(hashRecoveryCode));
    res.json({ recoveryCodes });
  });

  // ---- Session ---------------------------------------------------------------------------

  router.post('/auth/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE, clearCookieOptions(sessionCookieOptions(config)));
    res.status(204).end();
  });

  // Also answers half-signed-in users, so the web app knows which 2FA screen to show.
  router.get('/me', pending, async (req, res) => {
    const user = await users.findById(req.userId);
    if (!user) throw new HttpError(401, 'Not authenticated');
    res.json({
      ...toPublicUser(user),
      twoFactor: {
        enabled: Boolean(user.totpEnabledAt),
        verified: req.mfaVerified,
        recoveryCodesLeft: req.mfaVerified ? (user.recoveryCodeHashes?.length ?? 0) : undefined,
      },
    });
  });

  return router;
}
