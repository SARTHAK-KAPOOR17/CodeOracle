import mongoose from 'mongoose';

mongoose.set('strictQuery', true);

const { Schema } = mongoose;
const model = (name, schema) => mongoose.models[name] ?? mongoose.model(name, schema);

const userSchema = new Schema(
  {
    // GitHub sign-in (optional since email accounts exist; linked later from Settings).
    githubId: Number,
    login: { type: String, required: true }, // GitHub login, or the email's local part
    avatarUrl: String,
    email: String, // legacy: GitHub profile email; no longer collected (data minimization)
    // Email + password sign-in.
    localEmail: { type: String, lowercase: true, trim: true },
    passwordHash: String,
    // Authenticator-app 2FA (required for every user). Secrets are AES-GCM sealed.
    totpSecret: String,
    totpPendingSecret: String, // during enrollment, until the first code is confirmed
    totpEnabledAt: Date,
    totpLastStep: Number, // last accepted time step: a code works only once
    recoveryCodeHashes: [String],
    // Acceptance of the Terms of Service + Privacy Policy: which version and when (no IP).
    termsVersion: String,
    termsAcceptedAt: Date,
  },
  { timestamps: true },
);
// Partial unique indexes: users without a GitHub link or without a password are allowed.
userSchema.index(
  { githubId: 1 },
  {
    unique: true,
    name: 'githubId_unique',
    partialFilterExpression: { githubId: { $type: 'number' } },
  },
);
userSchema.index(
  { localEmail: 1 },
  {
    unique: true,
    name: 'localEmail_unique',
    partialFilterExpression: { localEmail: { $type: 'string' } },
  },
);

/**
 * Before email accounts, githubId had a plain unique index (githubId_1), which allows only one
 * user without a GitHub id. Replace it with the partial index above. Safe to run on every start.
 */
export async function migrateUserIndexes() {
  const indexes = await User.collection.indexes().catch(() => []);
  if (indexes.some((i) => i.name === 'githubId_1')) await User.collection.dropIndex('githubId_1');
  await User.syncIndexes();
}

const installationSchema = new Schema(
  {
    installationId: { type: Number, required: true, unique: true },
    accountId: { type: Number, required: true },
    accountLogin: { type: String, required: true },
    accountType: { type: String, enum: ['User', 'Organization'], required: true },
    // GitHub user who installed the app (from the installation.created webhook sender).
    installerGithubId: Number,
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    suspended: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const repoSchema = new Schema(
  {
    githubRepoId: { type: Number, required: true, unique: true },
    fullName: { type: String, required: true },
    installationId: { type: Number, required: true, index: true },
    defaultBranch: String,
    isPrivate: { type: Boolean, default: false },
    indexedAt: Date,
    indexedSha: String,
    indexedChunks: Number,
    active: { type: Boolean, default: true },
    // When the repo became inactive (uninstalled or removed). Its data is purged after the
    // retention period (RETENTION_INACTIVE_REPO_DAYS).
    deactivatedAt: Date,
    // Seeded sample repo for the public /demo page (F4.6). Never owned by a user or an
    // installation (installationId 0, githubRepoId 0), so it never shows up in anyone's list.
    demo: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export const ANALYSIS_STATUS = Object.freeze(['queued', 'running', 'completed', 'failed']);

const analysisSchema = new Schema(
  {
    repoId: { type: Schema.Types.ObjectId, ref: 'Repo', required: true },
    prNumber: { type: Number, required: true },
    prTitle: String,
    prAuthor: String,
    prUrl: String,
    headSha: { type: String, required: true },
    baseSha: { type: String, required: true },
    headRef: String,
    fromFork: Boolean, // head branch lives in a fork: fixes cannot be pushed to it
    status: { type: String, enum: ANALYSIS_STATUS, default: 'queued' },
    error: String,
    riskScore: Number,
    riskBreakdown: {
      hotspot: Number,
      churn: Number,
      testGap: Number,
      staticSeverity: Number,
      size: Number,
    },
    riskReasons: [String], // up to 3, biggest contributors first
    riskHistory: { type: String, enum: ['ok', 'unavailable', 'not_needed'] },
    counts: {
      critical: { type: Number, default: 0 },
      high: { type: Number, default: 0 },
      medium: { type: Number, default: 0 },
      low: { type: Number, default: 0 },
    },
    tools: [{ _id: false, name: String, status: String, error: String }],
    // Checkpoints so a retried job never re-runs the LLM or re-posts the review.
    analyzedAt: Date,
    reviewId: Number,
    reviewPostedAt: Date,
    rerunCount: { type: Number, default: 0 },
    summaryCommentId: Number,
    checkRunId: Number,
    durationMs: Number,
    llmTokens: { input: Number, output: Number },
    costUsd: Number,
    startedAt: Date,
    completedAt: Date,
  },
  { timestamps: true },
);
// Idempotency key (CLAUDE.md rule 5): one analysis per repo + PR + head commit.
analysisSchema.index({ repoId: 1, prNumber: 1, headSha: 1 }, { unique: true });
analysisSchema.index({ repoId: 1, createdAt: -1 });

export const ISSUE_SOURCES = Object.freeze(['gitleaks', 'eslint', 'semgrep', 'llm']);
export const SEVERITIES = Object.freeze(['critical', 'high', 'medium', 'low']);
export const ISSUE_CATEGORIES = Object.freeze([
  'bug',
  'security',
  'performance',
  'error-handling',
  'logic',
  'secret',
  'lint',
]);

const issueSchema = new Schema(
  {
    analysisId: { type: Schema.Types.ObjectId, ref: 'Analysis', required: true },
    repoId: { type: Schema.Types.ObjectId, ref: 'Repo', required: true },
    source: { type: String, enum: ISSUE_SOURCES, required: true },
    ruleId: String,
    file: { type: String, required: true },
    lineStart: { type: Number, required: true },
    lineEnd: { type: Number, required: true },
    severity: { type: String, enum: SEVERITIES, required: true },
    category: { type: String, enum: ISSUE_CATEGORIES, required: true },
    title: { type: String, required: true },
    explanation: String,
    suggestion: String,
    confidence: Number,
    fingerprint: { type: String, required: true },
    postedInline: { type: Boolean, default: false },
  },
  { timestamps: true },
);
// One issue per fingerprint per analysis; retries replace the set.
issueSchema.index({ analysisId: 1, fingerprint: 1 }, { unique: true });
issueSchema.index({ repoId: 1, createdAt: -1 });

// pending -> verified (fix PR opened) | failed | skipped; verified -> merged | closed (F3.5).
export const FIX_STATUS = Object.freeze([
  'pending',
  'verified',
  'failed',
  'skipped',
  'merged',
  'closed',
]);

const fixSchema = new Schema(
  {
    analysisId: { type: Schema.Types.ObjectId, ref: 'Analysis', required: true },
    repoId: { type: Schema.Types.ObjectId, ref: 'Repo', required: true },
    issueIds: [{ type: Schema.Types.ObjectId, ref: 'Issue' }], // one issue per fix today
    // The issue's fingerprint, title and file: they survive a re-run, which replaces the issues.
    fingerprint: { type: String, required: true },
    title: String,
    file: String,
    status: { type: String, enum: FIX_STATUS, default: 'pending' },
    reason: String, // why it failed or was skipped
    patch: String,
    explanation: String,
    testLogTail: String,
    branch: String,
    prNumber: Number, // the fix PR
    prUrl: String,
    durationMs: Number,
  },
  { timestamps: true },
);
// One fix per finding per analysis: a re-delivered job or a re-run never opens a second fix PR.
fixSchema.index({ analysisId: 1, fingerprint: 1 }, { unique: true });
fixSchema.index({ repoId: 1, prNumber: 1 });

export const User = model('User', userSchema);
export const Installation = model('Installation', installationSchema);
export const Repo = model('Repo', repoSchema);
export const Analysis = model('Analysis', analysisSchema);
export const Issue = model('Issue', issueSchema);
export const Fix = model('Fix', fixSchema);

export { mongoose };
