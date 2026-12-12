/**
 * "Faultline Risk" Check Run: the Bug Risk Score as a PR status.
 *   score < warnAt -> success · warnAt..failAt-1 -> neutral · >= failAt -> failure
 * Created once per analysis and updated afterwards (checkRunId), so retries and re-runs
 * never add a second check to the commit.
 */
import { sanitize } from './comments.js';

export const CHECK_NAME = 'Faultline Risk';
export const DEFAULT_THRESHOLDS = Object.freeze({ warnAt: 40, failAt: 70 });

export const FACTORS = Object.freeze([
  { key: 'hotspot', label: 'Hotspot (bug-fix history)', weight: 30 },
  { key: 'churn', label: 'Churn (90 days)', weight: 20 },
  { key: 'testGap', label: 'Test gap', weight: 20 },
  { key: 'staticSeverity', label: 'Issue severity', weight: 20 },
  { key: 'size', label: 'Change size', weight: 10 },
]);

const LEVEL_ICON = { low: '🟢', medium: '🟡', high: '🔴' };

export function riskLevel(score, { warnAt, failAt } = DEFAULT_THRESHOLDS) {
  if (score >= failAt) return 'high';
  if (score >= warnAt) return 'medium';
  return 'low';
}

export function conclusionFor(score, thresholds = DEFAULT_THRESHOLDS) {
  return { low: 'success', medium: 'neutral', high: 'failure' }[riskLevel(score, thresholds)];
}

/** Analyzer risk (snake_case factor list) -> what the Analysis document stores. */
export function toStoredRisk(risk) {
  if (!risk || typeof risk.score !== 'number') return null;
  const byName = Object.fromEntries((risk.factors ?? []).map((f) => [f.name, f.points]));
  return {
    riskScore: risk.score,
    riskBreakdown: {
      hotspot: byName.hotspot ?? 0,
      churn: byName.churn ?? 0,
      testGap: byName.test_gap ?? 0,
      staticSeverity: byName.static_severity ?? 0,
      size: byName.size ?? 0,
    },
    riskReasons: (risk.reasons ?? []).slice(0, 3).map((r) => String(r).slice(0, 300)),
    riskHistory: risk.history,
  };
}

const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Markdown shown on the check's page. Reasons contain repo paths: escaped as untrusted. */
export function formatCheckSummary(analysis, thresholds = DEFAULT_THRESHOLDS) {
  const score = analysis.riskScore;
  const level = riskLevel(score, thresholds);
  const out = [`**Bug Risk Score: ${score}/100** ${LEVEL_ICON[level]} ${level}`, ''];
  const reasons = analysis.riskReasons ?? [];
  if (reasons.length) {
    out.push('**Why**', '', ...reasons.map((r) => `- ${sanitize(r, 300)}`), '');
  }
  out.push('| Factor | Points | Max |', '|---|---:|---:|');
  for (const f of FACTORS) {
    out.push(`| ${f.label} | ${fmt(analysis.riskBreakdown?.[f.key] ?? 0)} | ${f.weight} |`);
  }
  if (analysis.riskHistory === 'unavailable') {
    out.push('', '> ⚠️ Git history could not be read: hotspot and churn were not scored.');
  }
  out.push(
    '',
    `<sub>Passes below ${thresholds.warnAt}, neutral below ${thresholds.failAt}, fails at ${thresholds.failAt} or more.</sub>`,
  );
  return out.join('\n');
}

export function buildCheckRun(analysis, { headSha, detailsUrl, thresholds = DEFAULT_THRESHOLDS }) {
  const score = analysis.riskScore;
  return {
    name: CHECK_NAME,
    head_sha: headSha,
    status: 'completed',
    conclusion: conclusionFor(score, thresholds),
    completed_at: new Date().toISOString(),
    external_id: String(analysis._id),
    ...(detailsUrl && { details_url: detailsUrl }),
    output: {
      title: `Risk ${score}/100 · ${riskLevel(score, thresholds)}`,
      summary: formatCheckSummary(analysis, thresholds),
    },
  };
}

/** Create the check run, or update the one this analysis already created. Returns its id. */
export async function upsertCheckRun(octokit, { owner, repo, checkRunId, run }) {
  if (checkRunId) {
    try {
      const { head_sha: _sha, ...update } = run;
      await octokit.request('PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}', {
        owner,
        repo,
        check_run_id: checkRunId,
        ...update,
      });
      return checkRunId;
    } catch (err) {
      if (err.status !== 404) throw err; // deleted on GitHub's side: create a new one
    }
  }
  const { data } = await octokit.request('POST /repos/{owner}/{repo}/check-runs', {
    owner,
    repo,
    ...run,
  });
  return data.id;
}
