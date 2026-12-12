import { Router } from 'express';
import { z } from 'zod';
import { Analysis, Fix, Installation, Issue, Repo, mongoose } from '@faultline/shared/models';
import { HttpError } from '../lib/errors.js';
import { enqueueAnalysis } from '../lib/queues.js';
import { LIMITS, rateLimit } from '../lib/rateLimit.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { installationIdsForUser } from '../services/installations.js';

const PAGE_SIZE = 20;
const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'invalid id');
const pageQuery = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) });

export function toRepo(repo, stats) {
  return {
    id: String(repo._id),
    fullName: repo.fullName,
    isPrivate: repo.isPrivate,
    defaultBranch: repo.defaultBranch ?? null,
    analysesCount: stats?.count ?? 0,
    avgRisk: typeof stats?.avgRisk === 'number' ? Math.round(stats.avgRisk) : null,
    lastAnalysis: stats?.last
      ? {
          id: String(stats.last._id),
          prNumber: stats.last.prNumber,
          status: stats.last.status,
          riskScore: stats.last.riskScore ?? null,
          createdAt: stats.last.createdAt,
        }
      : null,
  };
}

export function toAnalysis(a) {
  return {
    id: String(a._id),
    repoId: String(a.repoId),
    prNumber: a.prNumber,
    prTitle: a.prTitle ?? null,
    prAuthor: a.prAuthor ?? null,
    prUrl: a.prUrl ?? null,
    headSha: a.headSha,
    baseSha: a.baseSha,
    status: a.status,
    error: a.error ?? null,
    riskScore: a.riskScore ?? null,
    riskBreakdown: a.riskBreakdown ?? null,
    riskReasons: a.riskReasons ?? [],
    riskHistory: a.riskHistory ?? null,
    counts: a.counts ?? null,
    durationMs: a.durationMs ?? null,
    issuesCount: a.counts
      ? (a.counts.critical ?? 0) +
        (a.counts.high ?? 0) +
        (a.counts.medium ?? 0) +
        (a.counts.low ?? 0)
      : null,
    tools: (a.tools ?? []).map((t) => ({ name: t.name, status: t.status, error: t.error ?? null })),
    llmTokens: a.llmTokens ?? null,
    costUsd: a.costUsd ?? null,
    startedAt: a.startedAt ?? null,
    completedAt: a.completedAt ?? null,
    createdAt: a.createdAt,
  };
}

export const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

export function toIssue(i) {
  return {
    id: String(i._id),
    source: i.source,
    ruleId: i.ruleId ?? null,
    file: i.file,
    lineStart: i.lineStart,
    lineEnd: i.lineEnd,
    severity: i.severity,
    category: i.category,
    title: i.title,
    explanation: i.explanation ?? '',
    suggestion: i.suggestion ?? null,
    confidence: i.confidence ?? null,
    fingerprint: i.fingerprint,
  };
}

// The patch is included (it is shown in the dashboard); the test log only as a short tail.
export function toFix(f) {
  return {
    id: String(f._id),
    issueId: f.issueIds?.[0] ? String(f.issueIds[0]) : null,
    fingerprint: f.fingerprint,
    title: f.title ?? null,
    file: f.file ?? null,
    status: f.status,
    reason: f.reason ?? null,
    patch: f.patch ?? null,
    explanation: f.explanation ?? null,
    testLogTail: f.testLogTail ?? null,
    branch: f.branch ?? null,
    prNumber: f.prNumber ?? null,
    prUrl: f.prUrl?.startsWith('https://') ? f.prUrl : null,
    durationMs: f.durationMs ?? null,
    createdAt: f.createdAt,
  };
}

/** Load a repo only if it belongs to one of the user's installations (else 404, never 403). */
async function findOwnedRepo(userId, repoId) {
  const installationIds = await installationIdsForUser(userId);
  const repo = await Repo.findOne({
    _id: repoId,
    installationId: { $in: installationIds },
    demo: { $ne: true },
  }).lean();
  if (!repo) throw new HttpError(404, 'Repository not found');
  return repo;
}

export function reposRouter({ config, queues, rateLimitStore = null }) {
  const router = Router();
  router.use(['/repos', '/analyses'], requireAuth(config));

  router.get('/repos', async (req, res) => {
    const installationIds = await installationIdsForUser(req.userId);
    const repos = await Repo.find({
      installationId: { $in: installationIds },
      active: true,
      demo: { $ne: true },
    })
      .sort({ fullName: 1 })
      .lean();

    const stats = await Analysis.aggregate([
      { $match: { repoId: { $in: repos.map((r) => r._id) } } },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$repoId',
          count: { $sum: 1 },
          avgRisk: { $avg: '$riskScore' },
          last: { $first: '$$ROOT' },
        },
      },
    ]);
    const byRepo = new Map(stats.map((s) => [String(s._id), s]));
    res.json({ items: repos.map((r) => toRepo(r, byRepo.get(String(r._id)))) });
  });

  router.get('/repos/:id/analyses', async (req, res) => {
    const repoId = objectId.parse(req.params.id);
    const { page } = pageQuery.parse(req.query);
    const repo = await findOwnedRepo(req.userId, repoId);

    const [items, total] = await Promise.all([
      Analysis.find({ repoId: repo._id })
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .lean(),
      Analysis.countDocuments({ repoId: repo._id }),
    ]);
    res.json({
      repo: toRepo(repo),
      items: items.map(toAnalysis),
      page,
      pageSize: PAGE_SIZE,
      total,
    });
  });

  router.get('/analyses/:id', async (req, res) => {
    const id = objectId.parse(req.params.id);
    const analysis = await Analysis.findById(id).lean();
    if (!analysis) throw new HttpError(404, 'Analysis not found');
    const repo = await findOwnedRepo(req.userId, analysis.repoId).catch(() => {
      throw new HttpError(404, 'Analysis not found');
    });
    const issues = await Issue.find({ analysisId: analysis._id }).limit(1000).lean();
    issues.sort(
      (a, b) =>
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
        a.file.localeCompare(b.file) ||
        a.lineStart - b.lineStart,
    );
    const fixes = await Fix.find({ analysisId: analysis._id })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    res.json({
      analysis: toAnalysis(analysis),
      repo: toRepo(repo),
      issues: issues.map(toIssue),
      fixes: fixes.map(toFix),
    });
  });

  // Re-run a finished analysis. Requires a JSON body: cross-site pages cannot send one without a
  // CORS preflight, which only WEB_URL passes (CSRF guard even with SameSite=None cookies).
  const rerunLimit = rateLimit({
    store: rateLimitStore,
    name: 'rerun',
    ...LIMITS.rerun,
    key: (req) => req.userId,
  });

  router.post('/analyses/:id/rerun', rerunLimit, async (req, res) => {
    if (!req.is('application/json')) throw new HttpError(415, 'Expected application/json');
    const id = objectId.parse(req.params.id);
    const analysis = await Analysis.findById(id).lean();
    if (!analysis) throw new HttpError(404, 'Analysis not found');
    const repo = await findOwnedRepo(req.userId, analysis.repoId).catch(() => {
      throw new HttpError(404, 'Analysis not found');
    });
    const installation = await Installation.findOne({ installationId: repo.installationId }).lean();
    if (!repo.active || installation?.suspended) {
      throw new HttpError(409, 'Repository is not active');
    }
    if (!queues?.analysis) throw new HttpError(503, 'Queue is not available');

    // Atomic: only a finished analysis can be re-queued, so double clicks enqueue once.
    // Clearing analyzedAt re-runs the analyzer; the review checkpoint is kept on purpose, because a
    // re-run is on the same head SHA and a second inline review would duplicate comments (rule 5).
    // The summary comment (summaryCommentId) is updated in place.
    const queued = await Analysis.findOneAndUpdate(
      { _id: id, status: { $in: ['completed', 'failed'] } },
      {
        $set: { status: 'queued' },
        $unset: {
          error: 1,
          startedAt: 1,
          completedAt: 1,
          durationMs: 1,
          analyzedAt: 1,
        },
        $inc: { rerunCount: 1 },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!queued) throw new HttpError(409, 'Analysis is already queued or running');

    try {
      await enqueueAnalysis(
        queues.analysis,
        {
          repoId: String(repo._id),
          analysisId: String(queued._id),
          installationId: repo.installationId,
          repoFullName: repo.fullName,
          prNumber: queued.prNumber,
          baseSha: queued.baseSha,
          headSha: queued.headSha,
        },
        { attempt: queued.rerunCount },
      );
    } catch (err) {
      await Analysis.updateOne(
        { _id: id },
        { $set: { status: 'failed', error: 'Could not enqueue the re-run' } },
      );
      throw err;
    }
    req.log.info(
      { analysisId: String(id), repo: repo.fullName, prNumber: queued.prNumber },
      'analysis re-run enqueued',
    );
    res.status(202).json({ analysis: toAnalysis(queued) });
  });

  return router;
}
