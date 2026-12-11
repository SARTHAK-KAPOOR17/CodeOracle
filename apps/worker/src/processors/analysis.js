import { UnrecoverableError } from 'bullmq';
import { Analysis, Issue, SEVERITIES, mongoose } from '@faultline/shared/models';

const MAX_ERROR_LENGTH = 500;

function toIssue(f, { analysisId, repoId }) {
  return {
    analysisId,
    repoId,
    source: f.source,
    ruleId: f.rule_id ?? undefined,
    file: f.file,
    lineStart: f.line_start,
    lineEnd: f.line_end,
    severity: f.severity,
    category: f.category,
    title: f.title,
    explanation: f.explanation,
    suggestion: f.suggestion ?? undefined,
    confidence: f.confidence,
    fingerprint: f.fingerprint,
  };
}

export function countBySeverity(findings) {
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  for (const f of findings) counts[f.severity] += 1;
  return counts;
}

/** GitHub says the installation is gone or no longer authorized: retrying cannot succeed. */
function isPermanentGitHubError(err) {
  return [401, 403, 404].includes(err?.status);
}

/**
 * analysis job: installation token -> analyzer /v1/analyze -> Issue docs + counts.
 * Idempotent: a completed analysis is skipped, and a retry replaces that analysis's issues.
 */
export function createAnalysisProcessor({ githubApp, analyzer }) {
  async function process(data, { log }) {
    if (!mongoose.isValidObjectId(data.analysisId)) throw new UnrecoverableError('bad analysisId');

    const started = Date.now();
    const analysis = await Analysis.findOneAndUpdate(
      { _id: data.analysisId, status: { $in: ['queued', 'running', 'failed'] } },
      { $set: { status: 'running', startedAt: new Date(started) }, $unset: { error: 1 } },
      { new: true },
    ).lean();
    if (!analysis) {
      const exists = await Analysis.exists({ _id: data.analysisId });
      if (!exists) throw new UnrecoverableError('analysis not found');
      log.info('analysis already completed; skipping');
      return { skipped: true };
    }
    log.info('analysis running');

    let token;
    try {
      ({ token } = await githubApp.createInstallationToken(data.installationId));
    } catch (err) {
      const message = `could not create installation token (${err.status ?? err.name})`;
      if (isPermanentGitHubError(err)) throw new UnrecoverableError(message);
      throw new Error(message);
    }

    let result;
    try {
      result = await analyzer.analyze({
        repo_full_name: data.repoFullName,
        token,
        base_sha: data.baseSha,
        head_sha: data.headSha,
        pr_title: analysis.prTitle ?? null,
      });
    } catch (err) {
      if (err.retryable === false) throw new UnrecoverableError(err.message);
      throw err;
    }

    for (const tool of result.tools) {
      if (tool.status !== 'ok') log.warn({ tool: tool.name, status: tool.status }, 'tool degraded');
    }
    if (result.dropped) log.warn({ dropped: result.dropped }, 'invalid findings dropped');

    const issues = result.findings.map((f) =>
      toIssue(f, { analysisId: analysis._id, repoId: analysis.repoId }),
    );
    await Issue.deleteMany({ analysisId: analysis._id });
    if (issues.length) await Issue.insertMany(issues, { ordered: false });

    const counts = countBySeverity(result.findings);
    const completedAt = new Date();
    await Analysis.updateOne(
      { _id: analysis._id },
      {
        $set: {
          status: 'completed',
          counts,
          llmTokens: result.llm_tokens,
          completedAt,
          durationMs: completedAt - started,
        },
      },
    );
    log.info(
      {
        durationMs: completedAt - started,
        issues: issues.length,
        filesChanged: result.files_changed,
      },
      'analysis completed',
    );
    return { status: 'completed', issues: issues.length };
  }

  /** After the last retry: record the failure so the dashboard shows it. */
  async function onFinalFailure(job, err) {
    const id = job?.data?.analysisId;
    if (!mongoose.isValidObjectId(id)) return;
    await Analysis.updateOne(
      { _id: id, status: { $ne: 'completed' } },
      {
        $set: {
          status: 'failed',
          error: String(err?.message ?? 'unknown error').slice(0, MAX_ERROR_LENGTH),
          completedAt: new Date(),
        },
      },
    );
  }

  return { process, onFinalFailure };
}
