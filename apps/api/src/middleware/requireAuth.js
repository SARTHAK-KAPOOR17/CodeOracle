import { HttpError } from '../lib/errors.js';
import { SESSION_COOKIE, verifySession } from '../lib/session.js';

export function requireAuth(config) {
  return (req, _res, next) => {
    const userId = verifySession(req.cookies?.[SESSION_COOKIE], config.JWT_SECRET);
    if (!userId) return next(new HttpError(401, 'Not authenticated'));
    req.userId = userId;
    return next();
  };
}
