import { Analysis, Fix, Installation, Issue, Repo, User, mongoose } from './models/index.js';

/**
 * Version (= effective date) of the Terms of Service and Privacy Policy. Bump it when either
 * changes in a way users must accept again; the web app then asks every user to re-accept.
 * Keep in step with apps/web/src/legal/content.js.
 */
export const LEGAL_VERSION = '2026-12-12';

/** Default retention periods (days). Overridable with RETENTION_* env vars in the worker. */
export const RETENTION_DEFAULTS = Object.freeze({
  analysisDays: 180,
  inactiveRepoDays: 30,
});

/** Collection the analyzer writes code chunks + embeddings to (no Mongoose model in JS). */
const CODE_CHUNKS = 'codechunks';
const DAY_MS = 24 * 60 * 60 * 1000;

function chunks() {
  return mongoose.connection.db.collection(CODE_CHUNKS);
}

/** Delete analyses with their issues and fixes. */
async function deleteAnalyses(analysisIds) {
  if (!analysisIds.length) return 0;
  await Issue.deleteMany({ analysisId: { $in: analysisIds } });
  await Fix.deleteMany({ analysisId: { $in: analysisIds } });
  const { deletedCount } = await Analysis.deleteMany({ _id: { $in: analysisIds } });
  return deletedCount;
}

/** Delete repos and everything stored for them: analyses, issues, fixes and indexed code. */
export async function deleteRepoData(repoIds) {
  if (!repoIds.length) return { repos: 0, analyses: 0 };
  await Issue.deleteMany({ repoId: { $in: repoIds } });
  await Fix.deleteMany({ repoId: { $in: repoIds } });
  const analyses = (await Analysis.deleteMany({ repoId: { $in: repoIds } })).deletedCount;
  await chunks().deleteMany({
    repoId: { $in: repoIds.map((id) => new mongoose.Types.ObjectId(id)) },
  });
  const repos = (await Repo.deleteMany({ _id: { $in: repoIds }, demo: { $ne: true } }))
    .deletedCount;
  return { repos, analyses };
}

/**
 * Enforce the retention limits:
 * - analyses (with issues and fixes) older than `analysisDays`;
 * - repos inactive (uninstalled / removed) for more than `inactiveRepoDays`, with all their data.
 * The demo repo is never touched. Safe to run repeatedly.
 */
export async function purgeExpiredData({
  now = new Date(),
  analysisDays = RETENTION_DEFAULTS.analysisDays,
  inactiveRepoDays = RETENTION_DEFAULTS.inactiveRepoDays,
} = {}) {
  const demoIds = await Repo.find({ demo: true }).distinct('_id');
  const staleRepoIds = await Repo.find({
    demo: { $ne: true },
    active: false,
    deactivatedAt: { $lt: new Date(now - inactiveRepoDays * DAY_MS) },
  }).distinct('_id');
  const removed = await deleteRepoData(staleRepoIds);

  let analyses = removed.analyses;
  const cutoff = new Date(now - analysisDays * DAY_MS);
  // In batches, so a large backlog never builds one huge $in list.
  for (;;) {
    const ids = await Analysis.find({ createdAt: { $lt: cutoff }, repoId: { $nin: demoIds } })
      .select({ _id: 1 })
      .limit(1000)
      .lean();
    if (!ids.length) break;
    analyses += await deleteAnalyses(ids.map((a) => a._id));
  }
  return { repos: removed.repos, analyses };
}

/** Repos that belong to a user through their installations. */
async function userRepos(userId) {
  const installationIds = await Installation.find({ userId }).distinct('installationId');
  const repos = await Repo.find({ installationId: { $in: installationIds }, demo: { $ne: true } })
    .select({ _id: 1, fullName: 1, isPrivate: 1, active: 1, createdAt: 1 })
    .lean();
  return { installationIds, repos };
}

/**
 * Everything stored about a user (data access request). Secrets (password hash, 2FA secret,
 * recovery code hashes) are never exported; their presence is.
 */
export async function exportUserData(userId) {
  const user = await User.findById(userId).lean();
  if (!user) return null;
  const installations = await Installation.find({ userId })
    .select({ _id: 0, installationId: 1, accountLogin: 1, accountType: 1, createdAt: 1 })
    .lean();
  const { repos } = await userRepos(userId);
  const repoIds = repos.map((r) => r._id);
  const analyses = await Analysis.find({ repoId: { $in: repoIds } }).lean();
  const issues = await Issue.find({ repoId: { $in: repoIds } }).lean();
  const fixes = await Fix.find({ repoId: { $in: repoIds } }).lean();
  return {
    exportedAt: new Date().toISOString(),
    account: {
      id: String(user._id),
      login: user.login,
      email: user.localEmail ?? null,
      avatarUrl: user.avatarUrl ?? null,
      githubId: user.githubId ?? null,
      hasPassword: Boolean(user.passwordHash),
      twoFactorEnabledAt: user.totpEnabledAt ?? null,
      termsVersion: user.termsVersion ?? null,
      termsAcceptedAt: user.termsAcceptedAt ?? null,
      createdAt: user.createdAt,
    },
    installations,
    repos,
    analyses,
    issues,
    fixes,
    note: 'Indexed code chunks are copies of your repository files and are not included.',
  };
}

/** Installation ids a user owns (to uninstall the App before deleting the account). */
export async function userInstallationIds(userId) {
  return Installation.find({ userId }).distinct('installationId');
}

/**
 * Delete a user account and all data stored for their installations (deletion request).
 * Uninstall the App on GitHub first (the API route does), or new webhooks would store data again.
 */
export async function deleteUserAccount(userId) {
  const { installationIds, repos } = await userRepos(userId);
  const removed = await deleteRepoData(repos.map((r) => r._id));
  await Installation.deleteMany({ installationId: { $in: installationIds } });
  const { deletedCount } = await User.deleteOne({ _id: userId });
  return { user: deletedCount, installations: installationIds.length, ...removed };
}
