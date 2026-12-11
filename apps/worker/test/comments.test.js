import { describe, expect, it } from 'vitest';
import {
  MAX_INLINE,
  SUMMARY_MARKER,
  commentableLines,
  formatInlineComment,
  formatSummary,
  postReview,
  sanitize,
  upsertSummary,
} from '../src/github/comments.js';
import { addedPatch, fakeOctokit } from './fakeOctokit.js';

const HEAD = 'abcdef0'.padEnd(40, '1');
const REPO = { owner: 'alice', repo: 'api', prNumber: 7, headSha: HEAD };

const issue = (overrides = {}) => ({
  _id: overrides.fingerprint ?? 'x',
  source: 'llm',
  ruleId: null,
  file: 'src/user.js',
  lineStart: 12,
  lineEnd: 12,
  severity: 'high',
  category: 'logic',
  title: 'Balance check is inverted',
  explanation: 'Users with enough balance are rejected.',
  suggestion: 'Use `user.balance < total`.',
  confidence: 0.9,
  fingerprint: 'f'.repeat(40),
  ...overrides,
});

const secret = issue({
  source: 'gitleaks',
  ruleId: 'stripe-access-token',
  lineStart: 11,
  lineEnd: 11,
  severity: 'critical',
  category: 'secret',
  title: 'Hardcoded secret: Stripe',
  explanation: 'Rotate it.',
  suggestion: 'Load it from process.env.',
  confidence: 0.9,
  fingerprint: 'a'.repeat(40),
});

describe('formatting', () => {
  it('sanitizes HTML, fake markers and mentions', () => {
    expect(sanitize('<!-- faultline-summary --> hi @octocat')).toBe(
      '&lt;!-- faultline-summary --> hi @​octocat',
    );
    expect(sanitize('x'.repeat(10), 4)).toBe('xxxx…');
  });

  it('leaves code spans readable but still escapes the prose around them', () => {
    expect(sanitize('Use `a < b` not <b>@x</b>')).toBe('Use `a < b` not &lt;b>@\u200bx&lt;/b>');
    expect(sanitize('```js\nif (a < b) {}\n```')).toBe('```js\nif (a < b) {}\n```');
  });

  it('formats an inline comment', () => {
    expect(formatInlineComment(issue())).toMatchSnapshot();
    expect(formatInlineComment(secret)).toMatchSnapshot();
  });

  it('formats the summary comment', () => {
    const body = formatSummary({
      owner: 'alice',
      repo: 'api',
      headSha: HEAD,
      issues: [
        issue(),
        secret,
        issue({
          severity: 'low',
          title: 'Pipe | in <b>title</b>',
          fingerprint: 'c'.repeat(40),
          lineStart: 3,
          lineEnd: 4,
        }),
      ],
      inline: [secret],
      tools: [
        { name: 'gitleaks', status: 'ok' },
        { name: 'semgrep', status: 'timeout' },
        { name: 'llm', status: 'ok' },
      ],
      llmTokens: { input: 1200, output: 80 },
      risk: {
        score: 72,
        level: 'high',
        reasons: [
          '`src/payment.js` had 7 bug-fix commits in the last year',
          'ping @admin <img src=x>',
        ],
      },
      detailsUrl: 'https://app.example.com/analyses/abc',
    });
    expect(body.startsWith(SUMMARY_MARKER)).toBe(true);
    expect(body).toContain('**Bug Risk Score: 72/100** 🔴 high');
    expect(body).not.toContain('<img'); // reasons carry repo paths: escaped like all input
    expect(body).not.toContain('@admin');
    expect(body.split(SUMMARY_MARKER)).toHaveLength(2); // exactly one marker
    expect(body).toMatchSnapshot();
  });

  it('formats a clean summary', () => {
    const body = formatSummary({ owner: 'a', repo: 'b', headSha: HEAD, issues: [] });
    expect(body).toContain('✅ No issues found');
    expect(body).not.toContain('Risk Score'); // no score yet: no risk section
    expect(body).not.toContain('Open in Faultline');
  });

  it('computes commentable head lines from a patch', () => {
    const patch =
      '@@ -8,4 +8,5 @@ fn\n ctx\n-old\n+new1\n+new2\n ctx2\n\\ No newline at end of file';
    expect([...commentableLines(patch)]).toEqual([8, 9, 10, 11]);
    expect(commentableLines(undefined).size).toBe(0);
  });
});

describe('postReview', () => {
  it('posts at most 15 inline comments, most severe first, on commentable lines', async () => {
    const octokit = fakeOctokit();
    const many = Array.from({ length: 20 }, (_, i) =>
      issue({
        lineStart: i + 1,
        lineEnd: i + 1,
        severity: i < 3 ? 'critical' : 'low',
        fingerprint: String(i).padStart(40, '0'),
      }),
    );
    const outside = issue({ file: 'src/not-in-diff.js', fingerprint: 'e'.repeat(40) });
    const res = await postReview(octokit, { ...REPO, issues: [...many, outside] });

    expect(res.reviewId).toBe(77);
    expect(res.inline).toHaveLength(MAX_INLINE);
    expect(res.inline.slice(0, 3).every((i) => i.severity === 'critical')).toBe(true);
    expect(res.notInline).toContain(outside);
    const review = octokit.state.reviews[0];
    expect(review).toMatchObject({ commit_id: HEAD, event: 'COMMENT', pull_number: 7 });
    expect(review.comments[0]).toMatchObject({ path: 'src/user.js', side: 'RIGHT' });
  });

  it('uses start_line for multi-line issues', async () => {
    const octokit = fakeOctokit();
    await postReview(octokit, { ...REPO, issues: [issue({ lineStart: 3, lineEnd: 5 })] });
    expect(octokit.state.reviews[0].comments[0]).toMatchObject({ start_line: 3, line: 5 });
  });

  it('falls back to the summary when GitHub rejects a line (422)', async () => {
    const octokit = fakeOctokit({
      failReview: Object.assign(new Error('Line could not be resolved'), { status: 422 }),
    });
    const res = await postReview(octokit, { ...REPO, issues: [issue(), secret] });
    expect(res).toMatchObject({ reviewId: null, inline: [] });
    expect(res.notInline).toHaveLength(2);
  });

  it('posts nothing when no issue can be anchored', async () => {
    const octokit = fakeOctokit({ files: [{ filename: 'src/user.js', patch: addedPatch(2) }] });
    const res = await postReview(octokit, { ...REPO, issues: [issue()] });
    expect(res.reviewId).toBeNull();
    expect(octokit.state.reviews).toHaveLength(0);
  });

  it('rethrows other errors', async () => {
    const octokit = fakeOctokit({ failReview: Object.assign(new Error('boom'), { status: 500 }) });
    await expect(postReview(octokit, { ...REPO, issues: [issue()] })).rejects.toThrow('boom');
  });
});

describe('upsertSummary', () => {
  const args = { owner: 'alice', repo: 'api', prNumber: 7, appId: 123 };

  it('creates the summary once, then updates it in place', async () => {
    const octokit = fakeOctokit();
    const id = await upsertSummary(octokit, { ...args, body: `${SUMMARY_MARKER}\nv1` });
    const again = await upsertSummary(octokit, { ...args, body: `${SUMMARY_MARKER}\nv2` });
    expect(again).toBe(id);
    expect(octokit.state.comments).toHaveLength(1);
    expect(octokit.state.comments[0].body).toContain('v2');
  });

  it('updates a known comment id directly and recovers if it was deleted', async () => {
    const octokit = fakeOctokit({
      comments: [{ id: 5, body: `${SUMMARY_MARKER}\nold`, performed_via_github_app: { id: 123 } }],
    });
    expect(
      await upsertSummary(octokit, { ...args, body: `${SUMMARY_MARKER}\nnew`, knownCommentId: 5 }),
    ).toBe(5);
    expect(octokit.paginate).not.toHaveBeenCalled();

    const deleted = fakeOctokit();
    const id = await upsertSummary(deleted, {
      ...args,
      body: `${SUMMARY_MARKER}\nx`,
      knownCommentId: 999,
    });
    expect(id).not.toBe(999);
    expect(deleted.state.comments).toHaveLength(1);
  });

  it("ignores a human's comment that copies the marker", async () => {
    const octokit = fakeOctokit({
      comments: [{ id: 9, body: `${SUMMARY_MARKER} gotcha`, user: { type: 'User' } }],
    });
    const id = await upsertSummary(octokit, { ...args, body: `${SUMMARY_MARKER}\nreal` });
    expect(id).not.toBe(9);
    expect(octokit.state.comments.find((c) => c.id === 9).body).toContain('gotcha');
  });
});
