import { Installation, User, mongoose } from '@faultline/shared/models';

export { User };

export function toPublicUser(user) {
  return {
    id: String(user._id ?? user.id),
    login: user.login,
    avatarUrl: user.avatarUrl ?? null,
    email: user.localEmail ?? null,
    hasGitHub: typeof user.githubId === 'number',
    hasPassword: Boolean(user.passwordHash),
  };
}

const valid = (id) => mongoose.isValidObjectId(id);

/** Mongo-backed user repository. Injected into the app so tests can use an in-memory fake. */
export const mongoUserRepo = {
  // The GitHub profile email is not stored (data minimization); old values are removed.
  async upsertFromGitHub({ githubId, login, avatarUrl }) {
    const user = await User.findOneAndUpdate(
      { githubId },
      { $set: { login, avatarUrl }, $unset: { email: 1 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean();
    // An org installation may have been created before this user's first login.
    await linkPendingInstallations(user);
    return user;
  },

  async findById(id) {
    if (!valid(id)) return null;
    return User.findById(id).lean();
  },

  async findByEmail(email) {
    return User.findOne({ localEmail: email.toLowerCase() }).lean();
  },

  /** New email + password account, or null if the email is taken. */
  async createLocal({ email, passwordHash, termsVersion }) {
    try {
      const user = await User.create({
        localEmail: email.toLowerCase(),
        passwordHash,
        termsVersion,
        termsAcceptedAt: new Date(),
        login: email.toLowerCase().split('@')[0].slice(0, 64),
      });
      return user.toObject();
    } catch (err) {
      if (err?.code === 11000) return null;
      throw err;
    }
  },

  /** Attach a GitHub identity to a signed-in user: 'linked', or 'taken' by another account. */
  async linkGitHub(userId, { githubId, login, avatarUrl }) {
    const owner = await User.findOne({ githubId }).select({ _id: 1 }).lean();
    if (owner && String(owner._id) !== String(userId)) return 'taken';
    try {
      const user = await User.findOneAndUpdate(
        { _id: userId },
        { $set: { githubId, login, avatarUrl } },
        { returnDocument: 'after' },
      ).lean();
      if (!user) return 'taken';
      await linkPendingInstallations(user);
      return 'linked';
    } catch (err) {
      if (err?.code === 11000) return 'taken';
      throw err;
    }
  },

  async setPendingTotp(userId, sealedSecret) {
    await User.updateOne(
      { _id: userId, totpEnabledAt: { $exists: false } },
      { $set: { totpPendingSecret: sealedSecret } },
    );
  },

  /** Turn 2FA on once; false if it was already on (two tabs racing). */
  async enableTotp(userId, { sealedSecret, step, recoveryCodeHashes }) {
    const { modifiedCount } = await User.updateOne(
      { _id: userId, totpEnabledAt: { $exists: false } },
      {
        $set: {
          totpSecret: sealedSecret,
          totpEnabledAt: new Date(),
          totpLastStep: step,
          recoveryCodeHashes,
        },
        $unset: { totpPendingSecret: 1 },
      },
    );
    return modifiedCount === 1;
  },

  /** Record a used time step atomically: the same code is accepted only once. */
  async acceptTotpStep(userId, step) {
    const { modifiedCount } = await User.updateOne(
      {
        _id: userId,
        $or: [{ totpLastStep: { $lt: step } }, { totpLastStep: { $exists: false } }],
      },
      { $set: { totpLastStep: step } },
    );
    return modifiedCount === 1;
  },

  /** Spend a recovery code; false if unknown or already used. */
  async useRecoveryCode(userId, codeHash) {
    const { modifiedCount } = await User.updateOne(
      { _id: userId, recoveryCodeHashes: codeHash },
      { $pull: { recoveryCodeHashes: codeHash } },
    );
    return modifiedCount === 1;
  },

  async acceptTerms(userId, termsVersion) {
    await User.updateOne({ _id: userId }, { $set: { termsVersion, termsAcceptedAt: new Date() } });
  },

  async setRecoveryCodes(userId, recoveryCodeHashes) {
    await User.updateOne({ _id: userId }, { $set: { recoveryCodeHashes } });
  },
};

async function linkPendingInstallations(user) {
  if (typeof user.githubId !== 'number') return;
  await Installation.updateMany(
    { installerGithubId: user.githubId, userId: { $exists: false } },
    { $set: { userId: user._id } },
  );
}
