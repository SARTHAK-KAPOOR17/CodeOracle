import { Router } from 'express';
import { Analysis, Repo } from '@faultline/shared/models';
import { requireAuth } from '../middleware/requireAuth.js';
import { installationIdsForUser } from '../services/installations.js';
import { toAnalysis } from './repos.js';

const TREND_DAYS = 30;
const RECENT_LIMIT = 8;
const round = (n, digits = 0) =>
  typeof n === 'number' ? Math.round(n * 10 ** digits) / 10 ** digits : null;

/** GET /api/stats/overview — totals for the user's repositories (dashboard Overview page). */
export function statsRouter({ config, now = () => new Date() }) {
  const router = Router();

  router.get('/stats/overview', requireAuth(config), async (req, res) => {
    const installationIds = await installationIdsForUser(req.userId);
    const repos = await Repo.find({ installationId: { $in: installationIds }, active: true })
      .select({ _id: 1, fullName: 1 })
      .lean();
    const repoIds = repos.map((r) => r._id);
    const names = new Map(repos.map((r) => [String(r._id), r.fullName]));
    const since = new Date(now().getTime() - TREND_DAYS * 24 * 60 * 60 * 1000);
    since.setUTCHours(0, 0, 0, 0);

    const [totals = {}] = await Analysis.aggregate([
      { $match: { repoId: { $in: repoIds } } },
      {
        $group: {
          _id: null,
          analyses: { $sum: 1 },
          prs: { $addToSet: { repo: '$repoId', pr: '$prNumber' } },
          avgRisk: { $avg: '$riskScore' },
          critical: { $sum: { $ifNull: ['$counts.critical', 0] } },
          high: { $sum: { $ifNull: ['$counts.high', 0] } },
          medium: { $sum: { $ifNull: ['$counts.medium', 0] } },
          low: { $sum: { $ifNull: ['$counts.low', 0] } },
          inputTokens: { $sum: { $ifNull: ['$llmTokens.input', 0] } },
          outputTokens: { $sum: { $ifNull: ['$llmTokens.output', 0] } },
          costUsd: { $sum: { $ifNull: ['$costUsd', 0] } },
          completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
        },
      },
      { $set: { prs: { $size: '$prs' } } },
    ]);

    const trend = await Analysis.aggregate([
      { $match: { repoId: { $in: repoIds }, createdAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          analyses: { $sum: 1 },
          avgRisk: { $avg: '$riskScore' },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const recent = await Analysis.find({ repoId: { $in: repoIds } })
      .sort({ createdAt: -1 })
      .limit(RECENT_LIMIT)
      .lean();

    const issues = {
      critical: totals.critical ?? 0,
      high: totals.high ?? 0,
      medium: totals.medium ?? 0,
      low: totals.low ?? 0,
    };
    res.json({
      repos: repos.length,
      analyses: totals.analyses ?? 0,
      prsAnalyzed: totals.prs ?? 0,
      completed: totals.completed ?? 0,
      failed: totals.failed ?? 0,
      avgRisk: round(totals.avgRisk),
      issues: { ...issues, total: issues.critical + issues.high + issues.medium + issues.low },
      llm: {
        inputTokens: totals.inputTokens ?? 0,
        outputTokens: totals.outputTokens ?? 0,
        costUsd: round(totals.costUsd ?? 0, 4),
      },
      riskOverTime: trend.map((d) => ({
        date: d._id,
        analyses: d.analyses,
        avgRisk: round(d.avgRisk),
      })),
      recent: recent.map((a) => ({ ...toAnalysis(a), repoFullName: names.get(String(a.repoId)) })),
    });
  });

  return router;
}
