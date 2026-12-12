import { UnrecoverableError } from 'bullmq';
import { Analysis, Fix, Issue, Repo, SEVERITIES, mongoose } from '@faultline/shared/models';
import {
  DEFAULT_THRESHOLDS,
  buildCheckRun,
  toStoredRisk,
  upsertCheckRun,
} from '../github/checks.js';
import { postReview, upsertSummary } from '../github/comments.js';
import { detailsUrlFor as summaryDetailsUrl, summaryBody } from '../github/summary.js';
import { llmCostUsd, riskScore as riskScoreMetric } from '../metrics.js';
import { pickFixable } from './autofix.js';

const MAX_ERROR_LENGTH = 500;
const MAX_PR_BODY = 4000;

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

/** USD estimate from per-1M-token prices; undefined when prices are not configured. */
export function estimateCost(tokens, pricing = {}) {
  const { inputPerMTok, outputPerMTok } = pricing;
  if (inputPerMTok === undefined || outputPerMTok === undefined) return undefined;
  const usd = (tokens.input * inputPerMTok + tokens.output * outputPerMTok) / 1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}

/** GitHub says the installation/PR is gone or not authorized: retrying cannot succeed. */
function isPermanentGitHubError(err) {
  return [401, 403, 404].includes(err?.status);
}

function splitRepo(fullName) {
  const [owner, repo] = fullName.split('/');
  return { owner, repo };
}

/**
 * analysis job:
 *   1. analyze (installation token -> analyzer) and store issues   [checkpoint: analyzedAt]
 *   2. post one PR review with inline comments                      [checkpoint: reviewPostedAt]
 *   3. create/update the summary comment                            [summaryCommentId]
 *   4. create/update the "Faultline Risk" check run                 [checkRunId]
 *   5. queue auto-fix for critical/high issues (Day 8)               [jobId fix-<analysisId>]
 * Each checkpoint makes retries cheap and idempotent: no second LLM call, no duplicate review.
 */
export function createAnalysisProcessor({
  githubApp,
  analyzer,
  appId,
  pricing,
  enqueueIndex,
  enqueueAutofix,
  webUrl,
  riskThresholds = DEFAULT_THRESHOLDS,
}) {
  const detailsUrlFor = (analysis) => summaryDetailsUrl(webUrl, analysis._id);

  /** First analysis of a repo without an index: queue indexing so later reviews get context. */
  async function ensureIndexed(analysis, data, log) {
    if (!enqueueIndex) return;
    try {
      const repoDoc = await Repo.findById(analysis.repoId).select({ indexedSha: 1 }).lean();
      if (!repoDoc || repoDoc.indexedSha) return;
      await enqueueIndex({
        repoId: String(analysis.repoId),
        installationId: data.installationId,
        repoFullName: data.repoFullName,
      });
      log.info('repository not indexed yet; indexing queued');
    } catch (err) {
      log.warn({ err: { message: err.message } }, 'could not queue repository indexing');
    }
  }

  async function analyzeAndStore(analysis, data, octokit, log) {
    const { owner, repo } = splitRepo(data.repoFullName);
    await ensureIndexed(analysis, data, log);
    let prBody = null;
    try {
      const { data: pr } = await octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
        owner,
        repo,
        pull_number: data.prNumber,
      });
      prBody = typeof pr.body === 'string' ? pr.body.slice(0, MAX_PR_BODY) : null;
    } catch (err) {
      log.warn({ status: err.status }, 'could not read PR description; continuing without it');
    }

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
        pr_body: prBody,
        repo_id: String(analysis.repoId),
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

    const tools = result.tools.map((t) => ({
      name: t.name,
      status: t.status,
      error: t.error ?? undefined,
    }));
    const risk = toStoredRisk(result.risk);
    if (risk) riskScoreMetric.observe(risk.riskScore);
    const costUsd = estimateCost(result.llm_tokens, pricing);
    if (typeof costUsd === 'number') llmCostUsd.inc(costUsd);
    await Analysis.updateOne(
      { _id: analysis._id },
      {
        $set: {
          ...risk,
          counts: countBySeverity(result.findings),
          llmTokens: result.llm_tokens,
          costUsd,
          tools,
          analyzedAt: new Date(),
        },
      },
    );
    log.info(
      {
        issues: issues.length,
        filesChanged: result.files_changed,
        llmTokens: result.llm_tokens,
        riskScore: risk?.riskScore,
      },
      'analysis stored',
    );
    return { tools, llmTokens: result.llm_tokens };
  }

  async function publish(analysis, data, octokit, meta, log) {
    const { owner, repo } = splitRepo(data.repoFullName);
    const issues = await Issue.find({ analysisId: analysis._id }).lean();

    if (!analysis.reviewPostedAt) {
      const review = await postReview(octokit, {
        owner,
        repo,
        prNumber: data.prNumber,
        headSha: data.headSha,
        issues,
      });
      const inlineIds = new Set(review.inline.map((i) => String(i._id)));
      if (inlineIds.size) {
        await Issue.updateMany({ _id: { $in: [...inlineIds] } }, { $set: { postedInline: true } });
        for (const issue of issues) if (inlineIds.has(String(issue._id))) issue.postedInline = true;
      }
      await Analysis.updateOne(
        { _id: analysis._id },
        {
          $set: {
            reviewPostedAt: new Date(),
            ...(review.reviewId && { reviewId: review.reviewId }),
          },
        },
      );
      log.info(
        { inline: review.inline.length, notInline: review.notInline.length },
        'review posted',
      );
    }

    // Reuse the summary of an earlier push of this PR so it is updated, not duplicated.
    let knownCommentId = analysis.summaryCommentId;
    if (!knownCommentId) {
      const previous = await Analysis.findOne({
        repoId: analysis.repoId,
        prNumber: analysis.prNumber,
        summaryCommentId: { $exists: true },
      })
        .sort({ createdAt: -1 })
        .lean();
      knownCommentId = previous?.summaryCommentId;
    }
    const fixes = await Fix.find({ analysisId: analysis._id }).lean();
    const body = summaryBody({
      analysis: { ...analysis, tools: meta.tools ?? analysis.tools, llmTokens: meta.llmTokens },
      issues,
      fixes,
      owner,
      repo,
      riskThresholds,
      webUrl,
    });
    const summaryCommentId = await upsertSummary(octokit, {
      owner,
      repo,
      prNumber: data.prNumber,
      body,
      knownCommentId,
      appId,
    });
    await Analysis.updateOne({ _id: analysis._id }, { $set: { summaryCommentId } });
  }

  /** The risk score as a check on the PR's head commit. */
  async function publishCheck(analysis, data, octokit, log) {
    if (typeof analysis.riskScore !== 'number') return;
    const { owner, repo } = splitRepo(data.repoFullName);
    const run = buildCheckRun(analysis, {
      headSha: data.headSha,
      detailsUrl: detailsUrlFor(analysis),
      thresholds: riskThresholds,
    });
    const checkRunId = await upsertCheckRun(octokit, {
      owner,
      repo,
      checkRunId: analysis.checkRunId,
      run,
    });
    if (checkRunId !== analysis.checkRunId) {
      await Analysis.updateOne({ _id: analysis._id }, { $set: { checkRunId } });
    }
    log.info({ riskScore: analysis.riskScore, conclusion: run.conclusion }, 'risk check published');
  }

  async function process(data, { log }) {
    if (!mongoose.isValidObjectId(data.analysisId)) throw new UnrecoverableError('bad analysisId');

    const started = Date.now();
    const analysis = await Analysis.findOneAndUpdate(
      { _id: data.analysisId, status: { $in: ['queued', 'running', 'failed'] } },
      {
        $set: { status: 'running' },
        $min: { startedAt: new Date(started) },
        $unset: { error: 1 },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!analysis) {
      const exists = await Analysis.exists({ _id: data.analysisId });
      if (!exists) throw new UnrecoverableError('analysis not found');
      log.info('analysis already completed; skipping');
      return { skipped: true };
    }
    log.info({ resumed: Boolean(analysis.analyzedAt) }, 'analysis running');

    let octokit;
    try {
      octokit = await githubApp.getInstallationOctokit(data.installationId);
    } catch (err) {
      const message = `could not authenticate as installation (${err.status ?? err.name})`;
      if (isPermanentGitHubError(err)) throw new UnrecoverableError(message);
      throw new Error(message);
    }

    const meta = analysis.analyzedAt
      ? { tools: analysis.tools, llmTokens: analysis.llmTokens }
      : await analyzeAndStore(analysis, data, octokit, log);
    const current = await Analysis.findById(analysis._id).lean();

    const publishErrors = [];
    try {
      await publish(current, data, octokit, meta, log);
    } catch (err) {
      // Missing permissions will not fix themselves: keep the results, report, don't retry.
      if (!isPermanentGitHubError(err)) throw err;
      publishErrors.push(`could not post PR comments (${err.status})`);
      log.warn({ status: err.status }, 'PR comments not posted');
    }
    try {
      await publishCheck(current, data, octokit, log);
    } catch (err) {
      if (!isPermanentGitHubError(err)) throw err;
      publishErrors.push(`could not create the risk check (${err.status}; needs Checks: write)`);
      log.warn({ status: err.status }, 'risk check not published');
    }
    const publishError = publishErrors.length
      ? `${publishErrors.join('; ')}; check the app's permissions`
      : undefined;

    const completedAt = new Date();
    const durationMs = completedAt - (current.startedAt ?? new Date(started));
    await Analysis.updateOne(
      { _id: analysis._id },
      {
        $set: {
          status: 'completed',
          completedAt,
          durationMs,
          ...(publishError && { error: publishError }),
        },
      },
    );
    log.info({ durationMs }, 'analysis completed');
    await queueAutofix(current, data, log);
    return { status: 'completed' };
  }

  /**
   * Queue auto-fix for the worst issues. Never for fork PRs (the fix branch could not be
   * merged into the fork's head) and never fails the analysis: a fix is a bonus.
   */
  async function queueAutofix(analysis, data, log) {
    if (!enqueueAutofix || analysis.fromFork !== false || !analysis.headRef) return;
    try {
      const fixable = pickFixable(await Issue.find({ analysisId: analysis._id }).lean());
      if (!fixable.length) return;
      const jobId = await enqueueAutofix({
        analysisId: String(analysis._id),
        issueIds: fixable.map((i) => String(i._id)),
        installationId: data.installationId,
        repoFullName: data.repoFullName,
        prNumber: data.prNumber,
        headSha: data.headSha,
        headRef: analysis.headRef,
      });
      log.info({ jobId, issues: fixable.length }, 'auto-fix queued');
    } catch (err) {
      log.warn({ err: { message: err.message } }, 'could not queue auto-fix');
    }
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
