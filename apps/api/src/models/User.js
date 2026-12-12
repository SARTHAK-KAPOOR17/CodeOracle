import { Installation, User, mongoose } from '@faultline/shared/models';

export { User };

export function toPublicUser(user) {
  return {
    id: String(user._id ?? user.id),
    login: user.login,
    avatarUrl: user.avatarUrl ?? null,
    email: user.email ?? null,
  };
}

/** Mongo-backed user repository. Injected into the app so tests can use an in-memory fake. */
export const mongoUserRepo = {
  async upsertFromGitHub({ githubId, login, avatarUrl, email }) {
    const user = await User.findOneAndUpdate(
      { githubId },
      { $set: { login, avatarUrl, email } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean();
    // An org installation may have been created before this user's first login.
    await linkPendingInstallations(user);
    return user;
  },
  async findById(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    return User.findById(id).lean();
  },
};

async function linkPendingInstallations(user) {
  await Installation.updateMany(
    { installerGithubId: user.githubId, userId: { $exists: false } },
    { $set: { userId: user._id } },
  );
}
