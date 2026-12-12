import { z } from 'zod';
import { FIX_BRANCH_PREFIX, enqueueIndexRepo } from '@faultline/shared';
import { Analysis, Fix, Installation, Repo } from '@faultline/shared/models';
import { enqueueAnalysis } from '../lib/queues.js';
import {
  deactivateRepos,
  removeInstallation,
  syncRepos,
  upsertInstallation,
} from './installations.js';

// Only the fields we use are validated; GitHub payloads carry much more.
const account = z.object({ id: z.number(), login: z.string(), type: z.string() });
const repoRef = z.object({ id: z.number(), full_name: z.string(), private: z.boolean() });
const sender = z.object({ id: z.number() });

const installationEvent = z.object({
  action: z.string(),
  installation: z.object({ id: z.number(), account }),
  repositories: z.array(repoRef).optional(),
  sender,
});

const installationReposEvent = z.object({
  action: z.enum(['added', 'removed']),
  installation: z.object({ id: z.number(), account }),
  repositories_added: z.array(repoRef).default([]),
  repositories_removed: z.array(z.object({ id: z.number() })).default([]),
  sender,
});

const sha = z.string().regex(/^[0-9a-f]{40}$/);
const pullRequestEvent = z.object({
  action: z.string(),
  number: z.number().int().positive(),
  pull_request: z.object({
    title: z.string().max(1024),
    html_url: z.url({ protocol: /^https$/ }),
    user: z.object({ login: z.string() }),
    head: z.object({
      sha,
      ref: z.string(),
      repo: z.object({ id: z.number() }).nullish(), // null when the fork was deleted
    }),
    base: z.object({ sha }),
    merged: z.boolean().optional(),
  }),
  repository: repoRef.extend({ default_branch: z.string().optional() }),
  installation: z.object({ id: z.number() }),
});

const PR_ACTIONS = new Set(['opened', 'synchronize', 'reopened']);

/**
 * Queue indexing (RAG, Day 6) for newly connected repos that have no index yet. Best effort:
 * a failure only delays indexing, because the first analysis of a repo triggers it as well.
 */
async function enqueueIndexing(installationId, githubRepoIds, { queues, log }) {
  if (!queues?.indexRepo || !githubRepoIds.length) return 0;
  const repos = await Repo.find({
    installationId,
    githubRepoId: { $in: githubRepoIds },
    active: true,
    indexedSha: null,
  })
    .select({ _id: 1, fullName: 1 })
    .lean();
  const results = await Promise.allSettled(
    repos.map((r) =>
      enqueueIndexRepo(queues.indexRepo, {
        repoId: String(r._id),
        installationId,
        repoFullName: r.fullName,
      }),
    ),
  );
  const failed = results.filter((r) => r.status === 'rejected').length;
  if (failed) log.warn({ installationId, failed }, 'could not enqueue repo indexing');
  return repos.length - failed;
}

async function onInstallation(payload, { queues, log }) {
  const e = installationEvent.parse(payload);
  const installationId = e.installation.id;
  switch (e.action) {
    case 'created':
      await upsertInstallation({
        installationId,
        account: e.installation.account,
        installerGithubId: e.sender.id,
        suspended: false,
      });
      await syncRepos(installationId, e.repositories ?? [], { replace: true });
      await enqueueIndexing(
        installationId,
        (e.repositories ?? []).map((r) => r.id),
        { queues, log },
      );
      return { handled: 'installation.created' };
    case 'deleted':
      await removeInstallation(installationId);
      return { handled: 'installation.deleted' };
    case 'suspend':
    case 'unsuspend':
      await Installation.updateOne({ installationId }, { $set: { suspended: e.action === 'suspend' } });
      return { handled: `installation.${e.action}` };
    default:
      log.debug({ action: e.action }, 'installation action ignored');
      return { ignored: true };
  }
}

async function onInstallationRepositories(payload, { queues, log }) {
  const e = installationReposEvent.parse(payload);
  const installationId = e.installation.id;
  if (e.repositories_added.length) {
    await syncRepos(installationId, e.repositories_added);
    await enqueueIndexing(
      installationId,
      e.repositories_added.map((r) => r.id),
      { queues, log },
    );
  }
  if (e.repositories_removed.length) {
    await deactivateRepos(
      installationId,
      e.repositories_removed.map((r) => r.id),
    );
  }
  return { handled: `installation_repositories.${e.action}` };
}

async function upsertAnalysis(filter, onInsert, update) {
  try {
    return await Analysis.findOneAndUpdate(
      filter,
      { $setOnInsert: onInsert, $set: update },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean();
  } catch (err) {
    // Two concurrent deliveries can race on the unique index; the loser reads the winner's doc.
    if (err?.code === 11000) return Analysis.findOne(filter).lean();
    throw err;
  }
}

/** A Faultline fix PR was merged or closed: record it on the Fix (F3.5). */
async function onFixPullRequestClosed(e) {
  const repo = await Repo.findOne({ githubRepoId: e.repository.id }).select({ _id: 1 }).lean();
  if (!repo) return { ignored: true, reason: 'unknown repository' };
  const status = e.pull_request.merged ? 'merged' : 'closed';
  const { modifiedCount } = await Fix.updateOne(
    { repoId: repo._id, prNumber: e.number, branch: e.pull_request.head.ref, status: 'verified' },
    { $set: { status } },
  );
  return { handled: `fix.${status}`, updated: modifiedCount };
}

async function onPullRequest(payload, { queues, log }) {
  const e = pullRequestEvent.parse(payload);
  // Faultline's own fix PRs are never analyzed (no loops); only their outcome is recorded.
  if (e.pull_request.head.ref.startsWith(FIX_BRANCH_PREFIX)) {
    return e.action === 'closed' ? onFixPullRequestClosed(e) : { ignored: true, reason: 'fix PR' };
  }
  if (!PR_ACTIONS.has(e.action)) return { ignored: true };

  const installationId = e.installation.id;
  const installation = await Installation.findOne({ installationId }).lean();
  if (installation?.suspended) return { ignored: true, reason: 'installation suspended' };

  const repo = await Repo.findOneAndUpdate(
    { githubRepoId: e.repository.id },
    {
      $set: {
        fullName: e.repository.full_name,
        installationId,
        isPrivate: e.repository.private,
        ...(e.repository.default_branch && { defaultBranch: e.repository.default_branch }),
      },
      $setOnInsert: { active: true },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  if (!repo.active) return { ignored: true, reason: 'repository inactive' };

  const pr = e.pull_request;
  const analysis = await upsertAnalysis(
    { repoId: repo._id, prNumber: e.number, headSha: pr.head.sha },
    {
      baseSha: pr.base.sha,
      headRef: pr.head.ref,
      fromFork: pr.head.repo?.id !== e.repository.id,
      status: 'queued',
    },
    { prTitle: pr.title, prAuthor: pr.user.login, prUrl: pr.html_url },
  );

  // Re-deliveries of an already-started analysis do nothing; a still-queued one is re-enqueued,
  // which BullMQ dedupes by jobId (covers a crash between the upsert and the enqueue).
  if (analysis.status !== 'queued') return { analysisId: String(analysis._id), enqueued: false };

  const jobId = await enqueueAnalysis(queues.analysis, {
    repoId: String(repo._id),
    analysisId: String(analysis._id),
    installationId,
    repoFullName: repo.fullName,
    prNumber: e.number,
    baseSha: pr.base.sha,
    headSha: pr.head.sha,
  });
  log.info({ analysisId: String(analysis._id), repo: repo.fullName, prNumber: e.number, jobId }, 'analysis enqueued');
  return { analysisId: String(analysis._id), enqueued: true };
}

export const WEBHOOK_HANDLERS = Object.freeze({
  installation: onInstallation,
  installation_repositories: onInstallationRepositories,
  pull_request: onPullRequest,
});
