import jwt from 'jsonwebtoken';

export const SESSION_COOKIE = 'faultline_session';
export const STATE_COOKIE = 'faultline_oauth_state';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
// Between the first factor (password or GitHub) and the authenticator code.
export const PENDING_TTL_SECONDS = 10 * 60;
const JWT_OPTS = { algorithm: 'HS256', issuer: 'faultline-api', audience: 'faultline-web' };

/**
 * `mfa: true` only after the second factor. A pending session (`mfa: false`, 10 minutes) can
 * reach nothing but the 2FA routes. Sessions issued before 2FA existed carry no claim and
 * count as pending, so every user goes through 2FA (required for all).
 */
export function signSession(userId, secret, { mfa = false } = {}) {
  return jwt.sign({ sub: String(userId), mfa: mfa === true }, secret, {
    ...JWT_OPTS,
    expiresIn: mfa === true ? SESSION_TTL_SECONDS : PENDING_TTL_SECONDS,
  });
}

/** { userId, mfa }, or null if the token is missing, expired or tampered with. */
export function verifySession(token, secret) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, secret, {
      algorithms: [JWT_OPTS.algorithm],
      issuer: JWT_OPTS.issuer,
      audience: JWT_OPTS.audience,
    });
    if (typeof payload.sub !== 'string') return null;
    return { userId: payload.sub, mfa: payload.mfa === true };
  } catch {
    return null;
  }
}

function baseCookie(config) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.COOKIE_SAMESITE,
    domain: config.COOKIE_DOMAIN,
    path: '/',
  };
}

export function sessionCookieOptions(config, { mfa = true } = {}) {
  return {
    ...baseCookie(config),
    maxAge: (mfa ? SESSION_TTL_SECONDS : PENDING_TTL_SECONDS) * 1000,
  };
}

/** Short-lived CSRF state cookie, scoped to the auth routes. Lax so it survives GitHub's redirect. */
export function stateCookieOptions(config) {
  return {
    ...baseCookie(config),
    sameSite: config.COOKIE_SAMESITE === 'none' ? 'none' : 'lax',
    path: '/api/auth',
    maxAge: 10 * 60 * 1000,
  };
}

export function clearCookieOptions(opts) {
  const { maxAge: _maxAge, ...rest } = opts;
  return rest;
}
