import { Installation, Repo, User } from '@faultline/shared/models';

/**
 * Create/update an Installation. `userId` is only set when the caller has verified ownership;
 * an existing owner is never overwritten by someone else.
 */
export async function upsertInstallation({
  installationId,
  account,
  installerGithubId,
  userId,
  suspended,
}) {
  const set = {
    accountId: account.id,
    accountLogin: account.login,
    accountType: account.type === 'Organization' ? 'Organization' : 'User',
  };
  if (typeof suspended === 'boolean') set.suspended = suspended;
  if (installerGithubId) set.installerGithubId = installerGithubId;

  const doc = await Installation.findOneAndUpdate(
    { installationId },
    { $set: set },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );

  if (!doc.userId) {
    const ownerId = userId ?? (await userIdForGithubId(installerGithubId));
    if (ownerId) {
      doc.userId = ownerId;
      await doc.save();
    }
  }
  return doc;
}

async function userIdForGithubId(githubId) {
  if (!githubId) return null;
  const user = await User.findOne({ githubId }, { _id: 1 }).lean();
  return user?._id ?? null;
}

/** True if `user` may link this GitHub installation to their Faultline account. */
export function canClaimInstallation({ user, ghInstallation, existing }) {
  if (existing?.userId) return String(existing.userId) === String(user._id);
  if (ghInstallation.account?.type === 'User' && ghInstallation.account.id === user.githubId) {
    return true;
  }
  // Org installs: only the GitHub user who installed it (recorded from the webhook sender).
  return Boolean(existing?.installerGithubId) && existing.installerGithubId === user.githubId;
}

function repoFields(installationId, r) {
  const fields = {
    fullName: r.full_name,
    installationId,
    isPrivate: Boolean(r.private),
    active: true,
  };
  if (r.default_branch) fields.defaultBranch = r.default_branch;
  return fields;
}

/** Upsert repos. With `replace`, repos of this installation not in the list become inactive. */
export async function syncRepos(installationId, repos, { replace = false } = {}) {
  if (repos.length) {
    await Repo.bulkWrite(
      repos.map((r) => ({
        updateOne: {
          filter: { githubRepoId: r.id },
          update: { $set: repoFields(installationId, r), $unset: { deactivatedAt: 1 } },
          upsert: true,
        },
      })),
    );
  }
  if (replace) {
    await Repo.updateMany(
      { installationId, githubRepoId: { $nin: repos.map((r) => r.id) }, active: true },
      { $set: { active: false, deactivatedAt: new Date() } },
    );
  }
}

export async function deactivateRepos(installationId, githubRepoIds) {
  await Repo.updateMany(
    { installationId, githubRepoId: { $in: githubRepoIds }, active: true },
    { $set: { active: false, deactivatedAt: new Date() } },
  );
}

export async function removeInstallation(installationId) {
  await Repo.updateMany(
    { installationId, active: true },
    { $set: { active: false, deactivatedAt: new Date() } },
  );
  await Installation.deleteOne({ installationId });
}

/** Installation ids owned by a user (and not suspended). */
export async function installationIdsForUser(userId) {
  return Installation.find({ userId, suspended: false }).distinct('installationId');
}
