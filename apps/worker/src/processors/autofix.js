import { UnrecoverableError } from 'bullmq';
import { Analysis, Fix, Issue } from '@faultline/shared/models';
import { upsertSummary } from '../github/comments.js';
import { createFixPullRequest, formatFixPrBody } from '../github/fixPr.js';
import { detailsUrlFor, summaryBody } from '../github/summary.js';
import { fixesTotal } from '../metrics.js';

export const MAX_TARBALL_BYTES = 100 * 1024 * 1024;
const MAX_REASON = 300;

function splitRepo(fullName) {
  const [owner, repo] = fullName.split('/');
  return { owner, repo };
}

const cut = (text, max = MAX_REASON) => String(text ?? '').slice(0, max);

/** Issues worth an automatic fix: critical/high, not secrets (rotate those), worst first. */
export function pickFixable(issues, max = 3) {
  const rank = { critical: 0, high: 1 };
  return issues
    .filter((i) => i.severity in rank && i.category !== 'secret')
    .sort(
      (a, b) =>
        rank[a.severity] - rank[b.severity] ||
        (b.confidence ?? 0) - (a.confidence ?? 0) ||
        String(a._id).localeCompare(String(b._id)),
    )
    .slice(0, max);
}

const ANALYZER_STATUS = {
  invalid: ['failed', 'the generated fix was rejected'],
  failed: ['failed', 'the fix could not be generated'],
  skipped: ['skipped', 'not attempted'],
};

/**
 * autofix job (Day 8): for each issue, analyzer diff -> sandbox (repo's own tests, no network)
 * -> fix PR only when the tests pass. One Fix document per issue makes the job idempotent:
 * an issue whose Fix is no longer pending is never attempted again.
 */
export function createAutofixProcessor({
  githubApp,
  analyzer,
  sandbox,
  budget,
  appId,
  webUrl,
  riskThresholds,
  maxTarballBytes = MAX_TARBALL_BYTES,
}) {
  async function settle(fix, set, log) {
    await Fix.updateOne({ _id: fix._id, status: 'pending' }, { $set: set });
    fixesTotal.inc({ result: set.status });
    log.info({ fixId: String(fix._id), status: set.status, reason: set.reason }, 'fix settled');
  }

  async function process(data, { log }) {
    const started = Date.now();
    const { owner, repo } = splitRepo(data.repoFullName);
    const analysis = await Analysis.findById(data.analysisId).lean();
    if (!analysis) throw new UnrecoverableError('analysis not found');

    const issues = await Issue.find({
      _id: { $in: data.issueIds },
      analysisId: analysis._id,
    }).lean();
    const fixes = [];
    for (const issue of issues) {
      const fix = await Fix.findOneAndUpdate(
        { analysisId: analysis._id, fingerprint: issue.fingerprint },
        {
          $setOnInsert: {
            repoId: analysis.repoId,
            issueIds: [issue._id],
            title: issue.title,
            file: issue.file,
            status: 'pending',
          },
        },
        { upsert: true, returnDocument: 'after' },
      ).lean();
      if (fix.status === 'pending') fixes.push({ fix, issue });
    }
    if (!fixes.length) {
      log.info('every fix already settled; skipping');
      return { skipped: true };
    }

    const octokit = await githubApp.getInstallationOctokit(data.installationId);
    try {
      // Only fix the commit that was analyzed, on a PR that is still open.
      const { data: pr } = await octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
        owner,
        repo,
        pull_number: data.prNumber,
      });
      const stale =
        pr.state !== 'open'
          ? 'the pull request is no longer open'
          : pr.head.sha !== data.headSha
            ? 'the pull request has new commits'
            : null;

      const attempts = [];
      for (const item of fixes) {
        if (stale) {
          await settle(item.fix, { status: 'skipped', reason: stale }, log);
          continue;
        }
        // Rate limit: daily budgets per repository and installation (LLM + sandbox cost).
        const allowed = await budget.take({
          repoId: String(analysis.repoId),
          installationId: data.installationId,
        });
        if (!allowed.allowed)
          await settle(item.fix, { status: 'skipped', reason: allowed.reason }, log);
        else attempts.push(item);
      }
      if (attempts.length) await attempt(attempts, { data, analysis, octokit, owner, repo, log });
    } finally {
      await updateSummary({ analysis, octokit, owner, repo, log });
    }
    log.info({ durationMs: Date.now() - started }, 'autofix completed');
    return { status: 'completed' };
  }

  async function attempt(items, { data, analysis, octokit, owner, repo, log }) {
    // Read-only token for this one repository: the analyzer only clones.
    const { token } = await githubApp.createInstallationToken(data.installationId, {
      repositories: [repo],
      permissions: { contents: 'read' },
    });
    let generated;
    try {
      generated = await analyzer.fix({
        repo_full_name: data.repoFullName,
        token,
        head_sha: data.headSha,
        issues: items.map(({ issue }) => ({
          id: String(issue._id),
          file: issue.file,
          line_start: issue.lineStart,
          line_end: issue.lineEnd,
          severity: issue.severity,
          category: issue.category,
          title: issue.title,
          explanation: issue.explanation ?? '',
          suggestion: issue.suggestion ?? null,
        })),
      });
    } catch (err) {
      for (const { fix } of items) {
        await settle(fix, { status: 'failed', reason: cut(`analyzer error: ${err.message}`) }, log);
      }
      return;
    }

    const results = new Map(generated.fixes.map((r) => [r.issue_id, r]));
    let tarball;
    for (const { fix, issue } of items) {
      const result = results.get(String(issue._id));
      if (!result || result.status !== 'ok' || !result.diff) {
        const [status, fallback] = ANALYZER_STATUS[result?.status] ?? ['failed', 'no fix returned'];
        await settle(fix, { status, reason: cut(result?.error || fallback) }, log);
        continue;
      }
      const started = Date.now();
      try {
        tarball ??= await downloadTarball(octokit, { owner, repo, sha: data.headSha });
        const run = await sandbox.run({
          id: String(fix._id),
          tarball,
          patch: result.diff,
          file: issue.file,
        });
        const common = {
          patch: result.diff,
          explanation: cut(result.explanation, 1000),
          testLogTail: run.logTail,
          durationMs: Date.now() - started,
        };
        if (run.status !== 'passed') {
          await settle(fix, { ...common, status: 'failed', reason: cut(run.reason) }, log);
          continue;
        }
        const pr = await createFixPullRequest(octokit, {
          owner,
          repo,
          headSha: data.headSha,
          headRef: data.headRef,
          prNumber: data.prNumber,
          fixId: fix._id,
          file: issue.file,
          content: run.patchedContent,
          mode: result.mode,
          issue,
          body: formatFixPrBody({
            issue,
            explanation: result.explanation,
            logTail: run.logTail,
            prNumber: data.prNumber,
            detailsUrl: detailsUrlFor(webUrl, analysis._id),
          }),
        });
        await settle(
          fix,
          { ...common, status: 'verified', branch: pr.branch, prNumber: pr.number, prUrl: pr.url },
          log,
        );
      } catch (err) {
        const reason = err.status ? `GitHub returned ${err.status}` : err.message;
        await settle(
          fix,
          {
            status: 'failed',
            reason: cut(`sandbox or PR error: ${reason}`),
            durationMs: Date.now() - started,
          },
          log,
        );
      }
    }
  }

  async function downloadTarball(octokit, { owner, repo, sha }) {
    const res = await octokit.request('GET /repos/{owner}/{repo}/tarball/{ref}', {
      owner,
      repo,
      ref: sha,
    });
    const buf = Buffer.from(res.data);
    if (buf.length > maxTarballBytes) throw new Error('repository archive too large');
    return buf;
  }

  async function updateSummary({ analysis, octokit, owner, repo, log }) {
    try {
      const fresh = await Analysis.findById(analysis._id).lean();
      if (!fresh?.summaryCommentId) return;
      const [issues, fixes] = await Promise.all([
        Issue.find({ analysisId: analysis._id }).lean(),
        Fix.find({ analysisId: analysis._id }).lean(),
      ]);
      await upsertSummary(octokit, {
        owner,
        repo,
        prNumber: fresh.prNumber,
        body: summaryBody({ analysis: fresh, issues, fixes, owner, repo, riskThresholds, webUrl }),
        knownCommentId: fresh.summaryCommentId,
        appId,
      });
    } catch (err) {
      log.warn({ status: err.status, err: { message: err.message } }, 'summary not updated');
    }
  }

  /** The job will not run again: leave no fix pending forever. */
  async function onFinalFailure(job, err) {
    const id = job?.data?.analysisId;
    if (!id) return;
    await Fix.updateMany(
      { analysisId: id, status: 'pending' },
      {
        $set: {
          status: 'failed',
          reason: cut(`auto-fix job failed: ${err?.message ?? 'unknown'}`),
        },
      },
    ).catch(() => {});
  }

  return { process, onFinalFailure };
}
