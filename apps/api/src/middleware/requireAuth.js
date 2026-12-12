import { HttpError } from '../lib/errors.js';
import { SESSION_COOKIE, verifySession } from '../lib/session.js';

/**
 * Signed-in users only. By default the second factor must be done too; `allowPending` lets
 * a half-signed-in user (password or GitHub done, code not yet) reach the 2FA routes.
 */
export function requireAuth(config, { allowPending = false } = {}) {
  return (req, _res, next) => {
    const session = verifySession(req.cookies?.[SESSION_COOKIE], config.JWT_SECRET);
    if (!session) return next(new HttpError(401, 'Not authenticated'));
    if (!session.mfa && !allowPending) {
      return next(new HttpError(401, 'Two-factor authentication required'));
    }
    req.userId = session.userId;
    req.mfaVerified = session.mfa;
    return next();
  };
}
