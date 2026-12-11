import { vi } from 'vitest';

/** Patch where lines 1..n are all added (so every line is commentable). */
export const addedPatch = (n) =>
  `@@ -0,0 +1,${n} @@\n${Array.from({ length: n }, (_, i) => `+line ${i + 1}`).join('\n')}`;

/** In-memory GitHub: PR files, issue comments, reviews and check runs. */
export function fakeOctokit({
  files = [{ filename: 'src/user.js', patch: addedPatch(30) }],
  comments = [],
  failReview,
  failCheck,
  appId = 123,
} = {}) {
  const state = {
    comments: comments.map((c) => ({ ...c })),
    reviews: [],
    checkRuns: [],
    nextId: 1000,
    nextCheckId: 5000,
  };
  const request = vi.fn(async (route, params) => {
    switch (route) {
      case 'GET /repos/{owner}/{repo}/pulls/{pull_number}':
        return { data: { body: 'Adds payments. @someone please review' } };
      case 'POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews':
        if (failReview) throw failReview;
        state.reviews.push(params);
        return { data: { id: 77 + state.reviews.length - 1 } };
      case 'PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}': {
        const c = state.comments.find((x) => x.id === params.comment_id);
        if (!c) throw Object.assign(new Error('Not Found'), { status: 404 });
        c.body = params.body;
        return { data: c };
      }
      case 'POST /repos/{owner}/{repo}/issues/{issue_number}/comments': {
        const c = {
          id: state.nextId++,
          body: params.body,
          user: { type: 'Bot' },
          performed_via_github_app: { id: appId },
        };
        state.comments.push(c);
        return { data: c };
      }
      case 'POST /repos/{owner}/{repo}/check-runs': {
        if (failCheck) throw failCheck;
        const run = { ...params, id: state.nextCheckId++ };
        state.checkRuns.push(run);
        return { data: run };
      }
      case 'PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}': {
        if (failCheck) throw failCheck;
        const run = state.checkRuns.find((r) => r.id === params.check_run_id);
        if (!run) throw Object.assign(new Error('Not Found'), { status: 404 });
        Object.assign(run, params, { id: run.id, updates: (run.updates ?? 0) + 1 });
        return { data: run };
      }
      default:
        throw new Error(`unexpected route ${route}`);
    }
  });
  const paginate = vi.fn(async (route) => {
    if (route.endsWith('/files')) return files;
    if (route.endsWith('/comments')) return state.comments;
    throw new Error(`unexpected paginate ${route}`);
  });
  return { request, paginate, state };
}
