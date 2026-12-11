import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    githubId: { type: Number, required: true, unique: true },
    login: { type: String, required: true },
    avatarUrl: { type: String },
    email: { type: String },
  },
  { timestamps: true },
);

export const User = mongoose.models.User ?? mongoose.model('User', userSchema);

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
    return User.findOneAndUpdate(
      { githubId },
      { $set: { login, avatarUrl, email } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
  },
  async findById(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    return User.findById(id).lean();
  },
};
