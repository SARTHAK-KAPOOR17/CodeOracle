import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Analysis, Fix, Issue, Repo } from '@faultline/shared/models';
import { memoryRateStore } from '@faultline/shared/rateLimit';
import { clearTestMongo, startTestMongo, stopTestMongo } from '@faultline/shared/testing/mongo';
import { createAutofixBudget } from '../src/autofixBudget.js';
import { SUMMARY_MARKER } from '../src/github/comments.js';
import { codeBlock, formatFixPrBody } from '../src/github/fixPr.js';
import { createLogger } from '../src/logger.js';
import { createAutofixProcessor, pickFixable } from '../src/processors/autofix.js';
import { fakeOctokit } from './fakeOctokit.js';

const log = createLogger({ level: 'silent' });
const SHA = 'e'.repeat(40);
const DIFF = '--- a/src/cart.js\n+++ b/src/cart.js\n@@ -1 +1 @@\n-a\n+b\n';

beforeAll(startTestMongo, 120_000);
afterAll(stopTestMongo);
beforeEach(clearTestMongo);

async function seed({ issues = 1 } = {}) {
  const repo = await Repo.create({ githubRepoId: 1, fullName: 'o/r', installationId: 7 });
  const analysis = await Analysis.create({
    repoId: repo._id,
    prNumber: 5,
    headSha: SHA,
    baseSha: 'b'.repeat(40),
    headRef: 'feature/cart',
    fromFork: false,
    status: 'completed',
    summaryCommentId: 900,
    riskScore: 55,
  });
  const docs = await Issue.insertMany(
    Array.from({ length: issues }, (_, n) => ({
      analysisId: analysis._id,
      repoId: repo._id,
      source: 'llm',
      file: 'src/cart.js',
      lineStart: 3,
      lineEnd: 3,
      severity: 'high',
      category: 'bug',
      title: `Off-by-one in total ${n}`,
      explanation: 'reads past the end',
      confidence: 0.8,
      fingerprint: String(n).repeat(40).slice(0, 40),
    })),
  );
  return { repo, analysis, issues: docs };
}

const job = (analysis, issues) => ({
  analysisId: String(analysis._id),
  issueIds: issues.map((i) => String(i._id)),
  installationId: 7,
  repoFullName: 'o/r',
  prNumber: 5,
  headSha: SHA,
  headRef: 'feature/cart',
});

function deps({ octokit, fix, run, perRepo = 10, perInstallation = 30 } = {}) {
  const gh =
    octokit ??
    fakeOctokit({ comments: [{ id: 900, body: `${SUMMARY_MARKER}\nold`, user: { type: 'Bot' } }] });
  const createInstallationToken = vi.fn(async () => ({ token: 'ghs_readonly' }));
  return {
    gh,
    createInstallationToken,
    processor: createAutofixProcessor({
      githubApp: { getInstallationOctokit: vi.fn(async () => gh), createInstallationToken },
      analyzer: {
        fix:
          fix ??
          vi.fn(async (body) => ({
            fixes: body.issues.map((i) => ({
              issue_id: i.id,
              status: 'ok',
              diff: DIFF,
              explanation: 'loop bound',
              mode: '100644',
            })),
            duration_ms: 10,
          })),
      },
      sandbox: {
        run:
          run ??
          vi.fn(async () => ({
            status: 'passed',
            logTail: '# pass 3',
            patchedContent: Buffer.from('fixed\n'),
          })),
      },
      budget: createAutofixBudget({
        store: memoryRateStore(),
        perRepoPerDay: perRepo,
        perInstallationPerDay: perInstallation,
      }),
      appId: 123,
      webUrl: 'https://faultline.example.com',
    }),
  };
}

describe('autofix processor', () => {
  it('verifies a fix in the sandbox, opens a fix PR and updates the summary', async () => {
    const { analysis, issues } = await seed();
    const d = deps();
    await d.processor.process(job(analysis, issues), { log });

    const [fix] = await Fix.find().lean();
    expect(fix).toMatchObject({ status: 'verified', prNumber: 100, patch: DIFF });
    expect(fix.branch).toMatch(/^faultline\/fix-5-[0-9a-f]{7}$/);
    // The analyzer got a read-only token for this repository only.
    expect(d.createInstallationToken).toHaveBeenCalledWith(7, {
      repositories: ['r'],
      permissions: { contents: 'read' },
    });
    const [pull] = d.gh.state.pulls;
    expect(pull).toMatchObject({ base: 'feature/cart', head: fix.branch });
    expect(pull.title).toBe('fix: Off-by-one in total 0 (verified by Faultline)');
    expect(pull.body).toContain('# pass 3');
    expect(d.gh.state.trees[0].tree).toEqual([
      { path: 'src/cart.js', mode: '100644', type: 'blob', sha: 'blob1' },
    ]);
    expect(Buffer.from(d.gh.state.blobs[0].content, 'base64').toString()).toBe('fixed\n');
    expect(d.gh.state.commits[0].parents).toEqual([SHA]);
    expect(d.gh.state.comments[0].body).toContain('Verified fix: #100');
  });

  it('records failing tests and opens no PR', async () => {
    const { analysis, issues } = await seed();
    const run = vi.fn(async () => ({
      status: 'failed',
      reason: 'tests failed (exit 1)',
      logTail: 'not ok 1',
    }));
    const d = deps({ run });
    await d.processor.process(job(analysis, issues), { log });
    const [fix] = await Fix.find().lean();
    expect(fix).toMatchObject({
      status: 'failed',
      reason: 'tests failed (exit 1)',
      testLogTail: 'not ok 1',
    });
    expect(d.gh.state.pulls).toHaveLength(0);
    expect(d.gh.state.comments[0].body).toContain('Fix attempted, tests failed (exit 1)');
  });

  it('never retries a settled fix (re-delivered job)', async () => {
    const { analysis, issues } = await seed();
    const d = deps();
    await d.processor.process(job(analysis, issues), { log });
    const again = await d.processor.process(job(analysis, issues), { log });
    expect(again).toEqual({ skipped: true });
    expect(d.gh.state.pulls).toHaveLength(1);
    expect(await Fix.countDocuments()).toBe(1);
  });

  it('does not fix the same finding again after a re-run replaced the issues', async () => {
    const { analysis, issues } = await seed();
    const d = deps();
    await d.processor.process(job(analysis, issues), { log });
    await Issue.deleteMany({});
    const { _id, ...rest } = issues[0].toObject();
    const copy = await Issue.create(rest);
    expect(String(copy._id)).not.toBe(String(_id));
    const again = await d.processor.process(job(analysis, [copy]), { log });
    expect(again).toEqual({ skipped: true });
    expect(d.gh.state.pulls).toHaveLength(1);
  });

  it('skips fixes once the daily repository budget is spent', async () => {
    const { analysis, issues } = await seed({ issues: 3 });
    const d = deps({ perRepo: 2 });
    await d.processor.process(job(analysis, issues), { log });
    const fixes = await Fix.find().sort({ createdAt: 1 }).lean();
    expect(fixes.map((f) => f.status).sort()).toEqual(['skipped', 'verified', 'verified']);
    expect(fixes.find((f) => f.status === 'skipped').reason).toBe(
      'daily auto-fix limit reached for this repository (2)',
    );
  });

  it('skips everything when the PR moved on since the analysis', async () => {
    const { analysis, issues } = await seed();
    const octokit = fakeOctokit({ pr: { head: { sha: 'f'.repeat(40) } } });
    const d = deps({ octokit });
    await d.processor.process(job(analysis, issues), { log });
    const [fix] = await Fix.find().lean();
    expect(fix).toMatchObject({ status: 'skipped', reason: 'the pull request has new commits' });
    expect(d.createInstallationToken).not.toHaveBeenCalled();
  });

  it('marks rejected diffs as failed without running the sandbox', async () => {
    const { analysis, issues } = await seed();
    const run = vi.fn();
    const fix = vi.fn(async () => ({
      fixes: [
        { issue_id: String(issues[0]._id), status: 'invalid', error: 'diff changes nothing' },
      ],
      duration_ms: 1,
    }));
    await deps({ fix, run }).processor.process(job(analysis, issues), { log });
    expect(run).not.toHaveBeenCalled();
    expect((await Fix.findOne().lean()).reason).toBe('diff changes nothing');
  });

  it('turns a sandbox crash into a failed fix', async () => {
    const { analysis, issues } = await seed();
    const run = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED docker-proxy');
    });
    await deps({ run }).processor.process(job(analysis, issues), { log });
    expect((await Fix.findOne().lean()).status).toBe('failed');
  });

  it('marks pending fixes failed when the job dies', async () => {
    const { analysis, issues } = await seed();
    await Fix.create({
      analysisId: analysis._id,
      repoId: analysis.repoId,
      issueIds: [issues[0]._id],
      fingerprint: issues[0].fingerprint,
    });
    await deps().processor.onFinalFailure(
      { data: { analysisId: String(analysis._id) } },
      new Error('boom'),
    );
    expect((await Fix.findOne().lean()).status).toBe('failed');
  });
});

describe('fix helpers', () => {
  it('picks critical/high non-secret issues, worst first, at most 3', () => {
    const i = (id, severity, category = 'bug', confidence = 0.5) => ({
      _id: id,
      severity,
      category,
      confidence,
    });
    const picked = pickFixable([
      i('1', 'high'),
      i('2', 'critical', 'secret'),
      i('3', 'medium'),
      i('4', 'critical'),
      i('5', 'high', 'security', 0.9),
      i('6', 'high'),
    ]);
    expect(picked.map((x) => x._id)).toEqual(['4', '5', '1']);
  });

  it('keeps the test log inside its code block', () => {
    expect(codeBlock('a ``` b')).toBe('````text\na ``` b\n````');
    const body = formatFixPrBody({
      issue: { severity: 'high', title: 'x\n# injected', file: 'a`b.js', lineStart: 1 },
      logTail: '```\n@everyone',
      prNumber: 5,
    });
    expect(body).toContain("`a'b.js:1`");
    expect(body).not.toMatch(/\n# injected/);
  });
});
