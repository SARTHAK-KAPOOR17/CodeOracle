import { Router } from 'express';
import { z } from 'zod';
import { Analysis, Repo, mongoose } from '@faultline/shared/models';
import { HttpError } from '../lib/errors.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { installationIdsForUser } from '../services/installations.js';

const PAGE_SIZE = 20;
const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'invalid id');
const pageQuery = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) });

function toRepo(repo, stats) {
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
    counts: a.counts ?? null,
    durationMs: a.durationMs ?? null,
    llmTokens: a.llmTokens ?? null,
    costUsd: a.costUsd ?? null,
    startedAt: a.startedAt ?? null,
    completedAt: a.completedAt ?? null,
    createdAt: a.createdAt,
  };
}

/** Load a repo only if it belongs to one of the user's installations (else 404, never 403). */
async function findOwnedRepo(userId, repoId) {
  const installationIds = await installationIdsForUser(userId);
  const repo = await Repo.findOne({ _id: repoId, installationId: { $in: installationIds } }).lean();
  if (!repo) throw new HttpError(404, 'Repository not found');
  return repo;
}

export function reposRouter({ config }) {
  const router = Router();
  router.use(['/repos', '/analyses'], requireAuth(config));

  router.get('/repos', async (req, res) => {
    const installationIds = await installationIdsForUser(req.userId);
    const repos = await Repo.find({ installationId: { $in: installationIds }, active: true })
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
    // issues (Day 3) and fixes (Day 8) are added when those models exist
    res.json({ analysis: toAnalysis(analysis), repo: toRepo(repo), issues: [], fixes: [] });
  });

  return router;
}
