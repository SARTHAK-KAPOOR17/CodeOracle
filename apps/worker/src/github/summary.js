/** The PR summary comment, rendered the same way by the analysis and auto-fix jobs. */
import { riskLevel } from './checks.js';
import { formatSummary } from './comments.js';

export const detailsUrlFor = (webUrl, analysisId) =>
  webUrl ? new URL(`/analyses/${analysisId}`, webUrl).toString() : undefined;

export function summaryBody({ analysis, issues, fixes = [], owner, repo, riskThresholds, webUrl }) {
  return formatSummary({
    owner,
    repo,
    headSha: analysis.headSha,
    issues,
    inline: issues.filter((i) => i.postedInline),
    tools: analysis.tools ?? [],
    llmTokens: analysis.llmTokens,
    risk:
      typeof analysis.riskScore === 'number'
        ? {
            score: analysis.riskScore,
            level: riskLevel(analysis.riskScore, riskThresholds),
            reasons: analysis.riskReasons,
          }
        : undefined,
    fixes: fixes
      .filter((f) => f.status !== 'pending')
      .map((f) => ({
        status: f.status,
        prNumber: f.prNumber,
        reason: f.reason,
        title: f.title ?? 'an issue',
      })),
    detailsUrl: detailsUrlFor(webUrl, analysis._id),
  });
}
