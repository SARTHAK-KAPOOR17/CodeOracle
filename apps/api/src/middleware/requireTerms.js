import { LEGAL_VERSION } from '@faultline/shared/privacy';
import { HttpError } from '../lib/errors.js';
import { requireAuth } from './requireAuth.js';

/**
 * Signed in (2FA done) and the current Terms + Privacy Policy accepted. Guards the dashboard
 * API; `/me`, the auth routes and the data-rights routes stay open so a user can always read,
 * accept, export or delete.
 */
export function requireTerms(config, users) {
  const auth = requireAuth(config);
  return (req, res, next) =>
    auth(req, res, async (err) => {
      if (err) return next(err);
      try {
        const user = await users.findById(req.userId);
        if (!user) return next(new HttpError(401, 'Not authenticated'));
        if (user.termsVersion !== LEGAL_VERSION) {
          return next(
            new HttpError(403, 'Accept the Terms of Service and Privacy Policy to continue', {
              code: 'terms_required',
            }),
          );
        }
        return next();
      } catch (e) {
        return next(e);
      }
    });
}
