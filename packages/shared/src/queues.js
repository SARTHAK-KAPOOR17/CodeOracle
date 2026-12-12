import { z } from 'zod';

/** Queue names (ARCHITECTURE §5). */
export const QUEUES = Object.freeze({
  ANALYSIS: 'analysis',
  INDEX_REPO: 'index-repo',
  AUTOFIX: 'autofix',
});

const sha = z.string().regex(/^[0-9a-f]{40}$/i, 'must be a 40-char git SHA');
const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'must be a Mongo ObjectId');
// GitHub owner: alnum + hyphen (max 39); repo: [\w.-] (max 100), never '.' or '..'.
const repoFullName = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.\.?$)[\w.-]{1,100}$/, 'must be owner/repo');
const positiveInt = z.number().int().positive();

export const analysisJobSchema = z
  .object({
    analysisId: objectId,
    installationId: positiveInt,
    repoFullName,
    prNumber: positiveInt,
    baseSha: sha,
    headSha: sha,
  })
  .strict();

// sha is optional: without it the worker indexes the head of the default branch.
export const indexRepoJobSchema = z
  .object({
    repoId: objectId,
    installationId: positiveInt,
    repoFullName,
    sha: sha.optional(),
  })
  .strict();

export const autofixJobSchema = z
  .object({
    analysisId: objectId,
    issueIds: z.array(objectId).min(1).max(3),
    installationId: positiveInt,
    repoFullName,
    prNumber: positiveInt,
    headSha: sha,
    headRef: z.string().min(1).max(255),
  })
  .strict();

export const JOB_SCHEMAS = Object.freeze({
  [QUEUES.ANALYSIS]: analysisJobSchema,
  [QUEUES.INDEX_REPO]: indexRepoJobSchema,
  [QUEUES.AUTOFIX]: autofixJobSchema,
});

/** Default BullMQ job options per queue. */
export const JOB_OPTIONS = Object.freeze({
  [QUEUES.ANALYSIS]: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 1000,
    removeOnFail: false,
  },
  [QUEUES.INDEX_REPO]: {
    attempts: 2,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 100,
    removeOnFail: false,
  },
  [QUEUES.AUTOFIX]: { attempts: 1, removeOnComplete: 100, removeOnFail: false },
});

export const CONCURRENCY = Object.freeze({
  [QUEUES.ANALYSIS]: 3,
  [QUEUES.INDEX_REPO]: 1,
  [QUEUES.AUTOFIX]: 1,
});

/** Deterministic job ids used for dedupe (CLAUDE.md rule 5). BullMQ forbids ':' in custom ids, so '-' is used. */
export const analysisJobId = ({ repoId, prNumber, headSha }) => `${repoId}-${prNumber}-${headSha}`;
export const indexJobId = ({ repoId, sha: s }) => `${repoId}-${s ?? 'latest'}`;
export const autofixJobId = ({ analysisId }) => `fix-${analysisId}`;

/** Branches of the PRs Faultline opens. PRs from these branches are never analyzed. */
export const FIX_BRANCH_PREFIX = 'faultline/fix-';

/** Enqueue auto-fix for an analysis: at most one job per analysis (jobId). */
export async function enqueueAutofix(queue, data) {
  const job = parseJob(QUEUES.AUTOFIX, data);
  const jobId = autofixJobId(job);
  await queue.add(QUEUES.AUTOFIX, job, { ...JOB_OPTIONS[QUEUES.AUTOFIX], jobId });
  return jobId;
}

/**
 * Enqueue an index-repo job. A "latest" job (no sha) is removed once finished, so a later
 * trigger can index again; while it is waiting/running, duplicates are no-ops (one per repo).
 */
export async function enqueueIndexRepo(queue, data) {
  const job = parseJob(QUEUES.INDEX_REPO, data);
  const jobId = indexJobId(job);
  const opts = { ...JOB_OPTIONS[QUEUES.INDEX_REPO], jobId };
  if (!job.sha) Object.assign(opts, { removeOnComplete: true, removeOnFail: { age: 3600 } });
  await queue.add(QUEUES.INDEX_REPO, job, opts);
  return jobId;
}

/** Validate job data for a queue; throws ZodError on invalid input. */
export function parseJob(queueName, data) {
  const schema = JOB_SCHEMAS[queueName];
  if (!schema) throw new Error(`Unknown queue: ${queueName}`);
  return schema.parse(data);
}
