import { createHash } from 'node:crypto';
import { Analysis, Fix, Issue, Repo } from '@faultline/shared/models';

/**
 * Sample data for the public /demo page (PRD F4.6). Everything here is made up and labelled
 * "Demo data" in the UI: no GitHub links (prUrl stays empty), no real repository, no real people.
 */
export const DEMO_REPO = Object.freeze({
  githubRepoId: 0,
  installationId: 0,
  fullName: 'faultline-demo/shop-api',
  defaultBranch: 'main',
  isPrivate: false,
  demo: true,
});

const sha = (seed) => createHash('sha1').update(`demo:${seed}`).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

const issue = (source, file, lineStart, severity, category, title, explanation, extra = {}) => ({
  source,
  file,
  lineStart,
  lineEnd: extra.lineEnd ?? lineStart,
  severity,
  category,
  title,
  explanation,
  ruleId: extra.ruleId,
  suggestion: extra.suggestion,
  confidence: extra.confidence ?? (source === 'llm' ? 0.8 : undefined),
  fingerprint: sha(`${file}:${lineStart}:${title}`),
});

const tools = (llm = 'ok') => [
  { name: 'gitleaks', status: 'ok' },
  { name: 'eslint', status: 'ok' },
  { name: 'semgrep', status: 'ok' },
  { name: 'rag', status: llm },
  { name: 'llm', status: llm },
  { name: 'risk', status: 'ok' },
];

const FIX_PATCH = `--- a/src/orders/total.js
+++ b/src/orders/total.js
@@ -9,7 +9,7 @@ export function orderTotal(items, discount) {
   let total = 0;
-  for (let i = 0; i <= items.length; i++) {
+  for (let i = 0; i < items.length; i++) {
     total += items[i].price * items[i].quantity;
   }
   return applyDiscount(total, discount);
`;

/** Five pull requests, newest first in the UI. `ageDays` places them over the last two weeks. */
export const DEMO_ANALYSES = [
  {
    prNumber: 42,
    prTitle: 'Add Stripe webhook handler for refunds',
    prAuthor: 'maya-dev',
    ageDays: 1,
    durationMs: 48_200,
    llmTokens: { input: 18_450, output: 1_320 },
    costUsd: 0.0088,
    riskScore: 78,
    riskBreakdown: { hotspot: 21, churn: 14, testGap: 20, staticSeverity: 18, size: 5 },
    riskReasons: [
      '`src/payments/webhooks.js` had 9 bug-fix commits in the last year',
      'source files changed without matching test changes',
      '1 critical and 1 high issue on the changed lines',
    ],
    issues: [
      issue(
        'gitleaks',
        'src/payments/config.js',
        4,
        'critical',
        'secret',
        'Stripe secret key committed',
        'A live-looking Stripe secret key is hardcoded. Anyone with read access to the repository can use it. Rotate the key and load it from an environment variable.',
        { ruleId: 'stripe-access-token' },
      ),
      issue(
        'llm',
        'src/payments/webhooks.js',
        27,
        'high',
        'security',
        'Webhook signature is not verified',
        'The handler parses `req.body` and issues refunds without checking the `Stripe-Signature` header, so anyone who finds the URL can trigger refunds.',
        {
          lineEnd: 34,
          suggestion:
            'Verify with stripe.webhooks.constructEvent(rawBody, signature, endpointSecret) before acting.',
          confidence: 0.9,
        },
      ),
      issue(
        'llm',
        'src/payments/webhooks.js',
        41,
        'medium',
        'error-handling',
        'Refund failure is swallowed',
        'The `catch` block logs and returns 200, so Stripe never retries a refund that failed on our side.',
        { suggestion: 'Return a 5xx so the event is redelivered.', confidence: 0.75 },
      ),
    ],
  },
  {
    prNumber: 41,
    prTitle: 'Order totals: support bundle discounts',
    prAuthor: 'sam-k',
    ageDays: 3,
    durationMs: 36_900,
    llmTokens: { input: 12_100, output: 940 },
    costUsd: 0.006,
    riskScore: 64,
    riskBreakdown: { hotspot: 24, churn: 12, testGap: 10, staticSeverity: 14, size: 4 },
    riskReasons: [
      '`src/orders/total.js` had 11 bug-fix commits in the last year',
      '1 high issue on the changed lines',
      'some source files changed without a matching test',
    ],
    issues: [
      issue(
        'llm',
        'src/orders/total.js',
        10,
        'high',
        'bug',
        'Loop reads one element past the end of `items`',
        '`i <= items.length` runs one extra iteration; `items[items.length]` is undefined and `.price` throws a TypeError for every non-empty order.',
        { suggestion: 'Use `i < items.length`.', confidence: 0.95 },
      ),
      issue(
        'eslint',
        'src/orders/discounts.js',
        18,
        'low',
        'lint',
        "'bundleSize' is assigned a value but never used",
        'Unused variable (no-unused-vars).',
        { ruleId: 'no-unused-vars' },
      ),
    ],
    fix: {
      status: 'verified',
      title: 'Loop reads one element past the end of `items`',
      file: 'src/orders/total.js',
      patch: FIX_PATCH,
      explanation:
        'Stop the loop at the last index: `i < items.length` instead of `i <= items.length`.',
      testLogTail:
        '> shop-api@1.4.0 test\n> vitest run\n\n ✓ test/orders/total.test.js (6 tests) 14ms\n ✓ test/orders/discounts.test.js (9 tests) 21ms\n\n Test Files  2 passed (2)\n      Tests  15 passed (15)',
      branch: 'faultline/fix-41-a1b2c3d',
      durationMs: 71_400,
    },
  },
  {
    prNumber: 40,
    prTitle: 'Search: filter products by category',
    prAuthor: 'lee-ops',
    ageDays: 6,
    durationMs: 29_300,
    llmTokens: { input: 9_800, output: 610 },
    costUsd: 0.0045,
    riskScore: 55,
    riskBreakdown: { hotspot: 9, churn: 8, testGap: 20, staticSeverity: 16, size: 2 },
    riskReasons: [
      'source files changed without matching test changes',
      '1 high issue on the changed lines',
      '`src/search/products.js` changed often in the last 90 days',
    ],
    issues: [
      issue(
        'semgrep',
        'src/search/products.js',
        22,
        'high',
        'security',
        'SQL query built from user input',
        'The `category` query parameter is concatenated into the SQL string, which allows SQL injection.',
        {
          ruleId: 'javascript.lang.security.audit.sqli.node-postgres-sqli',
          suggestion: "Use a parameterized query: `WHERE category = $1`, with [category].",
        },
      ),
    ],
  },
  {
    prNumber: 39,
    prTitle: 'Send order confirmation emails in the background',
    prAuthor: 'maya-dev',
    ageDays: 9,
    durationMs: 33_700,
    llmTokens: { input: 10_900, output: 720 },
    costUsd: 0.005,
    riskScore: 38,
    riskBreakdown: { hotspot: 6, churn: 6, testGap: 10, staticSeverity: 13, size: 3 },
    riskReasons: [
      '1 medium issue on the changed lines',
      'some source files changed without a matching test',
      'small change',
    ],
    issues: [
      issue(
        'llm',
        'src/notifications/email.js',
        15,
        'medium',
        'bug',
        'Promise from sendMail is not awaited',
        '`sendMail()` returns a promise that is neither awaited nor caught; a rejected send becomes an unhandled rejection and the order is marked "notified" anyway.',
        { suggestion: 'await it inside try/catch, or attach .catch() and record the failure.' },
      ),
    ],
  },
  {
    prNumber: 38,
    prTitle: 'Docs: update local setup steps',
    prAuthor: 'sam-k',
    ageDays: 13,
    durationMs: 12_400,
    llmTokens: { input: 2_100, output: 90 },
    costUsd: 0.0009,
    riskScore: 6,
    riskBreakdown: { hotspot: 0, churn: 2, testGap: 0, staticSeverity: 0, size: 4 },
    riskReasons: ['documentation only', 'small change'],
    issues: [],
  },
];

function countBySeverity(issues) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const i of issues) counts[i.severity] += 1;
  return counts;
}

/**
 * Replace the demo repository and everything under it with fresh sample data. Idempotent;
 * touches only documents of the repo flagged `demo: true`.
 */
export async function seedDemo({ now = Date.now() } = {}) {
  const old = await Repo.find({ demo: true }, { _id: 1 }).lean();
  const oldIds = old.map((r) => r._id);
  if (oldIds.length > 0) {
    await Promise.all([
      Fix.deleteMany({ repoId: { $in: oldIds } }),
      Issue.deleteMany({ repoId: { $in: oldIds } }),
      Analysis.deleteMany({ repoId: { $in: oldIds } }),
    ]);
    await Repo.deleteMany({ _id: { $in: oldIds } });
  }

  const repo = await Repo.create({ ...DEMO_REPO, indexedAt: new Date(now - DAY) });
  let issues = 0;
  for (const spec of DEMO_ANALYSES) {
    const createdAt = new Date(now - spec.ageDays * DAY);
    const completedAt = new Date(createdAt.getTime() + spec.durationMs);
    const analysis = await Analysis.create({
      repoId: repo._id,
      prNumber: spec.prNumber,
      prTitle: spec.prTitle,
      prAuthor: spec.prAuthor,
      headSha: sha(`head:${spec.prNumber}`),
      baseSha: sha(`base:${spec.prNumber}`),
      headRef: `feature/pr-${spec.prNumber}`,
      fromFork: false,
      status: 'completed',
      riskScore: spec.riskScore,
      riskBreakdown: spec.riskBreakdown,
      riskReasons: spec.riskReasons,
      riskHistory: 'ok',
      counts: countBySeverity(spec.issues),
      tools: tools(),
      durationMs: spec.durationMs,
      llmTokens: spec.llmTokens,
      costUsd: spec.costUsd,
      analyzedAt: completedAt,
      startedAt: createdAt,
      completedAt,
      createdAt,
      updatedAt: completedAt,
    });
    const created = await Issue.insertMany(
      spec.issues.map((i) => ({ ...i, analysisId: analysis._id, repoId: repo._id })),
    );
    issues += created.length;
    if (spec.fix) {
      const target = created.find((i) => i.title === spec.fix.title);
      await Fix.create({
        ...spec.fix,
        analysisId: analysis._id,
        repoId: repo._id,
        issueIds: target ? [target._id] : [],
        fingerprint: target?.fingerprint ?? sha('fix'),
        prNumber: spec.prNumber + 1000,
      });
    }
  }
  return { repoId: String(repo._id), analyses: DEMO_ANALYSES.length, issues };
}
