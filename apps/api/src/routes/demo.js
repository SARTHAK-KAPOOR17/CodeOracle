import { Router } from 'express';
import { z } from 'zod';
import { Analysis, Fix, Issue, Repo, mongoose } from '@faultline/shared/models';
import { HttpError } from '../lib/errors.js';
import { SEVERITY_ORDER, toAnalysis, toFix, toIssue, toRepo } from './repos.js';

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'invalid id');

/**
 * Public, read-only sample data for the /demo page (F4.6). No session needed; it can only ever
 * read the repository flagged `demo: true` (seeded with `npm run seed:demo -w apps/api`).
 * Same response shapes as the signed-in routes, so the dashboard components are reused.
 */
export function demoRouter() {
  const router = Router();

  async function demoRepo() {
    const repo = await Repo.findOne({ demo: true }).lean();
    if (!repo) throw new HttpError(404, 'The demo is not set up');
    return repo;
  }

  router.get('/demo', async (_req, res) => {
    const repo = await demoRepo();
    const analyses = await Analysis.find({ repoId: repo._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    const scores = analyses.map((a) => a.riskScore).filter((s) => typeof s === 'number');
    const avgRisk = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    const [issues, fixesVerified] = await Promise.all([
      Issue.countDocuments({ repoId: repo._id }),
      Fix.countDocuments({ repoId: repo._id, status: { $in: ['verified', 'merged'] } }),
    ]);
    res.json({
      repo: toRepo(repo, { count: analyses.length, avgRisk, last: analyses[0] }),
      items: analyses.map(toAnalysis),
      stats: {
        analyses: analyses.length,
        issues,
        fixesVerified,
        avgRisk: avgRisk === null ? null : Math.round(avgRisk),
      },
    });
  });

  router.get('/demo/analyses/:id', async (req, res) => {
    const id = objectId.parse(req.params.id);
    const repo = await demoRepo();
    // Scoped to the demo repo: a real analysis id gets the same 404 as an unknown one.
    const analysis = await Analysis.findOne({ _id: id, repoId: repo._id }).lean();
    if (!analysis) throw new HttpError(404, 'Analysis not found');
    const [issues, fixes] = await Promise.all([
      Issue.find({ analysisId: analysis._id }).limit(1000).lean(),
      Fix.find({ analysisId: analysis._id }).sort({ createdAt: 1, _id: 1 }).lean(),
    ]);
    issues.sort(
      (a, b) =>
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
        a.file.localeCompare(b.file) ||
        a.lineStart - b.lineStart,
    );
    res.json({
      analysis: toAnalysis(analysis),
      repo: toRepo(repo),
      issues: issues.map(toIssue),
      fixes: fixes.map(toFix),
    });
  });

  return router;
}
