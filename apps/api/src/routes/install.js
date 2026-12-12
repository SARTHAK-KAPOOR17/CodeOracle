import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/errors.js';
import { SESSION_COOKIE, verifySession } from '../lib/session.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { canClaimInstallation, syncRepos, upsertInstallation } from '../services/installations.js';
import { Installation } from '@faultline/shared/models';

const callbackQuery = z.object({
  installation_id: z.coerce.number().int().positive(),
  setup_action: z.enum(['install', 'update', 'request']).optional(),
});

export function installRouter({ config, githubApp, users }) {
  const router = Router();
  const dashboard = (status) => new URL(`/dashboard?install=${status}`, config.WEB_URL).toString();

  const ensureConfigured = (_req, _res, next) =>
    githubApp ? next() : next(new HttpError(503, 'GitHub App is not configured'));

  router.get('/install/url', requireAuth(config), ensureConfigured, (_req, res) => {
    res.json({ url: githubApp.installUrl() });
  });

  // GitHub redirects the browser here after install/update. installation_id comes from the
  // query string, so it is untrusted: ownership is verified before linking.
  router.get('/install/callback', ensureConfigured, async (req, res) => {
    const session = verifySession(req.cookies?.[SESSION_COOKIE], config.JWT_SECRET);
    if (!session?.mfa) {
      return res.redirect(302, new URL('/login?login=required', config.WEB_URL).toString());
    }
    const { userId } = session;

    const parsed = callbackQuery.safeParse(req.query);
    if (!parsed.success) return res.redirect(302, dashboard('failed'));
    const { installation_id: installationId, setup_action: action } = parsed.data;
    if (action === 'request') return res.redirect(302, dashboard('requested'));

    const user = await users.findById(userId);
    if (!user)
      return res.redirect(302, new URL('/login?login=required', config.WEB_URL).toString());

    let ghInstallation;
    try {
      ghInstallation = await githubApp.getInstallation(installationId);
    } catch (err) {
      req.log.warn(
        { installationId, status: err.status },
        'install callback: unknown installation',
      );
      return res.redirect(302, dashboard('failed'));
    }

    const existing = await Installation.findOne({ installationId }).lean();
    if (!canClaimInstallation({ user, ghInstallation, existing })) {
      // Org installs are linked when the installation.created webhook (sender = installer) arrives.
      req.log.info({ installationId, userId }, 'install callback: ownership not yet verifiable');
      return res.redirect(302, dashboard('pending'));
    }

    await upsertInstallation({
      installationId,
      account: ghInstallation.account,
      userId: user._id,
      suspended: Boolean(ghInstallation.suspended_at),
    });
    const repos = await githubApp.listInstallationRepos(installationId);
    await syncRepos(installationId, repos, { replace: true });
    req.log.info({ installationId, userId, repos: repos.length }, 'installation linked');
    return res.redirect(302, dashboard('success'));
  });

  return router;
}
