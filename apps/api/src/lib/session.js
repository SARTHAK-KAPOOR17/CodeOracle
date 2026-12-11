import jwt from 'jsonwebtoken';

export const SESSION_COOKIE = 'faultline_session';
export const STATE_COOKIE = 'faultline_oauth_state';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const JWT_OPTS = { algorithm: 'HS256', issuer: 'faultline-api', audience: 'faultline-web' };

export function signSession(userId, secret) {
  return jwt.sign({ sub: String(userId) }, secret, { ...JWT_OPTS, expiresIn: SESSION_TTL_SECONDS });
}

/** Returns the user id, or null if the token is missing, expired or tampered with. */
export function verifySession(token, secret) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, secret, {
      algorithms: [JWT_OPTS.algorithm],
      issuer: JWT_OPTS.issuer,
      audience: JWT_OPTS.audience,
    });
    return typeof payload.sub === 'string' ? payload.sub : null;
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

export function sessionCookieOptions(config) {
  return { ...baseCookie(config), maxAge: SESSION_TTL_SECONDS * 1000 };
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
