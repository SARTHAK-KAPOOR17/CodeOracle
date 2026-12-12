/**
 * PR feedback: one review with inline comments + one summary comment that is updated in place.
 * All text from tools and the LLM is untrusted: it is escaped before it reaches GitHub.
 */

export const SUMMARY_MARKER = '<!-- faultline-summary -->';
export const MAX_INLINE = 15;
export const MAX_SUMMARY_ROWS = 50;

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const EMOJI = { critical: '🔴', high: '🟠', medium: '🟡', low: '🔵' };
const LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const TOOL_ICON = { ok: '✅', skipped: '⏭️', failed: '⚠️', timeout: '⏱️' };
const RISK_ICON = { low: '🟢', medium: '🟡', high: '🔴' };

// Fenced blocks and inline code spans: GitHub renders them literally (no HTML, no mentions).
const CODE_RE = /(```[\s\S]*?```|`[^`\n]+`)/g;

/**
 * Escape untrusted text: no raw HTML (so no fake markers), no @-mention pings.
 * Code spans are left as-is, because entities inside them would show up literally.
 */
export function sanitize(text, max = 2000) {
  const raw = String(text ?? '').trim();
  const clipped = raw.length > max ? `${raw.slice(0, max)}…` : raw;
  return clipped
    .split(CODE_RE)
    .map((part, i) =>
      i % 2 === 1 ? part : part.replace(/</g, '&lt;').replace(/@(?=[A-Za-z0-9_-])/g, '@​'),
    )
    .join('');
}

const cell = (text, max = 200) => sanitize(text, max).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
const code = (text) => String(text ?? '').replace(/`/g, "'");

export function sortIssues(issues) {
  return [...issues].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      (b.confidence ?? 0) - (a.confidence ?? 0) ||
      a.file.localeCompare(b.file) ||
      a.lineStart - b.lineStart,
  );
}

export function formatInlineComment(issue) {
  const parts = [
    `${EMOJI[issue.severity]} **${LABEL[issue.severity]}** · ${sanitize(issue.title, 300)}`,
  ];
  if (issue.explanation) parts.push(sanitize(issue.explanation));
  if (issue.suggestion) parts.push(`**Suggestion:** ${sanitize(issue.suggestion)}`);
  const rule = issue.ruleId ? ` \`${code(issue.ruleId)}\`` : '';
  const confidence =
    issue.source === 'llm' && typeof issue.confidence === 'number'
      ? ` · confidence ${Math.round(issue.confidence * 100)}%`
      : '';
  const ai = issue.source === 'llm' ? ' · 🤖 AI-generated, may be wrong' : '';
  parts.push(`<sub>Faultline · ${issue.source}${rule}${confidence}${ai}</sub>`);
  return parts.join('\n\n');
}

/** Lines on the head side (RIGHT) that GitHub accepts comments on: added + context lines. */
export function commentableLines(patch) {
  const lines = new Set();
  if (!patch) return lines;
  let next = null;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }
    if (next === null || line.startsWith('\\')) continue;
    if (line.startsWith('-')) continue;
    lines.add(next);
    next += 1;
  }
  return lines;
}

function locationUrl({ owner, repo, headSha }, issue) {
  const path = issue.file.split('/').map(encodeURIComponent).join('/');
  const range =
    issue.lineEnd > issue.lineStart
      ? `L${issue.lineStart}-L${issue.lineEnd}`
      : `L${issue.lineStart}`;
  return `https://github.com/${owner}/${repo}/blob/${headSha}/${path}#${range}`;
}

/**
 * Post one review with up to MAX_INLINE comments on lines GitHub can anchor to.
 * Returns { reviewId, inline, notInline } where notInline lists issues for the summary.
 */
export async function postReview(octokit, { owner, repo, prNumber, headSha, issues }) {
  const sorted = sortIssues(issues);
  if (!sorted.length) return { reviewId: null, inline: [], notInline: [] };

  const files = await octokit.paginate('GET /repos/{owner}/{repo}/pulls/{pull_number}/files', {
    owner,
    repo,
    pull_number: prNumber,
    per_page: 100,
  });
  const valid = new Map(files.map((f) => [f.filename, commentableLines(f.patch)]));

  const inline = [];
  const notInline = [];
  for (const issue of sorted) {
    const lines = valid.get(issue.file);
    const anchorable = lines?.has(issue.lineStart) && lines.has(issue.lineEnd);
    if (anchorable && inline.length < MAX_INLINE) inline.push(issue);
    else notInline.push(issue);
  }
  if (!inline.length) return { reviewId: null, inline: [], notInline };

  const comments = inline.map((issue) => ({
    path: issue.file,
    line: issue.lineEnd,
    side: 'RIGHT',
    ...(issue.lineEnd > issue.lineStart && { start_line: issue.lineStart, start_side: 'RIGHT' }),
    body: formatInlineComment(issue),
  }));

  try {
    const { data } = await octokit.request(
      'POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews',
      {
        owner,
        repo,
        pull_number: prNumber,
        commit_id: headSha,
        event: 'COMMENT',
        body: `Faultline left ${inline.length} inline comment${inline.length === 1 ? '' : 's'}. See the summary comment for everything else.`,
        comments,
      },
    );
    return { reviewId: data.id, inline, notInline };
  } catch (err) {
    // 422 "line could not be resolved" (diff moved, file too large, ...): list them instead.
    if (err.status === 422) return { reviewId: null, inline: [], notInline: sortIssues(issues) };
    throw err;
  }
}

function countsLine(counts) {
  return ['critical', 'high', 'medium', 'low']
    .map((s) => `${EMOJI[s]} ${counts?.[s] ?? 0} ${s}`)
    .join(' · ');
}

export function formatSummary({
  owner,
  repo,
  headSha,
  issues,
  inline = [],
  tools = [],
  llmTokens,
  risk, // { score, level, reasons } or undefined
  fixes = [], // [{ status, prNumber, reason, title }]
  detailsUrl,
}) {
  const sha = headSha.slice(0, 7);
  const inlineSet = new Set(inline.map((i) => i.fingerprint));
  const counts = Object.fromEntries(['critical', 'high', 'medium', 'low'].map((s) => [s, 0]));
  for (const i of issues) counts[i.severity] += 1;

  const out = [SUMMARY_MARKER, '## 🔍 Faultline review', ''];
  if (typeof risk?.score === 'number') {
    out.push(`**Bug Risk Score: ${risk.score}/100** ${RISK_ICON[risk.level] ?? ''} ${risk.level}`);
    for (const reason of risk.reasons ?? []) out.push(`- ${sanitize(reason, 300)}`);
    out.push('');
  }
  if (!issues.length) {
    out.push(`✅ No issues found on the lines changed in \`${sha}\`.`);
  } else {
    out.push(
      `**${issues.length} issue${issues.length === 1 ? '' : 's'}** on the lines changed in \`${sha}\`: ${countsLine(counts)}`,
      '',
      '| | Issue | Location | Source |',
      '|---|---|---|---|',
    );
    const rows = sortIssues(issues).slice(0, MAX_SUMMARY_ROWS);
    for (const i of rows) {
      const where = `[\`${code(cell(i.file, 120))}:${i.lineStart}\`](${locationUrl({ owner, repo, headSha }, i)})`;
      const mark = inlineSet.has(i.fingerprint) ? ' 💬' : '';
      out.push(`| ${EMOJI[i.severity]} | ${cell(i.title)}${mark} | ${where} | ${i.source} |`);
    }
    if (issues.length > rows.length) out.push('', `…and ${issues.length - rows.length} more.`);
    out.push('', '💬 = also posted as an inline comment.');
  }

  if (fixes.length) {
    out.push('', '**🛠️ Auto-fix**');
    for (const f of fixes) {
      const title = cell(f.title, 120);
      if (f.status === 'verified' || f.status === 'merged') {
        out.push(`- ✅ Verified fix: #${f.prNumber} — ${title}`);
      } else if (f.status === 'closed') {
        out.push(`- Verified fix #${f.prNumber} was closed — ${title}`);
      } else if (f.status === 'failed') {
        out.push(`- ❌ Fix attempted, ${cell(f.reason ?? 'tests failed', 120)} — ${title}`);
      } else {
        out.push(`- ⏭️ Not fixed automatically (${cell(f.reason ?? 'skipped', 120)}) — ${title}`);
      }
    }
  }

  const degraded = tools.filter((t) => t.status !== 'ok');
  out.push('', '<details><summary>Analysis details</summary>', '');
  out.push(
    tools.length
      ? tools.map((t) => `${TOOL_ICON[t.status] ?? '•'} ${t.name}: ${t.status}`).join(' · ')
      : 'No tool details.',
  );
  if (llmTokens && (llmTokens.input || llmTokens.output)) {
    out.push('', `LLM tokens: ${llmTokens.input} in / ${llmTokens.output} out`);
  }
  out.push('', '</details>');
  if (degraded.length) {
    out.push(
      '',
      `> ⚠️ ${degraded.map((t) => t.name).join(', ')} did not run fully; results may be incomplete.`,
    );
  }
  const link = detailsUrl ? ` · [Open in Faultline](${detailsUrl})` : '';
  const aiNote = issues.some((i) => i.source === 'llm')
    ? ' · Findings marked "llm" are AI-generated and can be wrong'
    : '';
  out.push('', `<sub>Updated for commit ${sha}${link}${aiNote}</sub>`);
  return out.join('\n');
}

function isOurs(comment, appId) {
  if (!comment.body?.includes(SUMMARY_MARKER)) return false;
  if (appId) return String(comment.performed_via_github_app?.id) === String(appId);
  return comment.user?.type === 'Bot';
}

/** Update the existing summary comment (known id, or found by marker) or create one. */
export async function upsertSummary(
  octokit,
  { owner, repo, prNumber, body, knownCommentId, appId },
) {
  const update = (id) =>
    octokit.request('PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}', {
      owner,
      repo,
      comment_id: id,
      body,
    });

  if (knownCommentId) {
    try {
      await update(knownCommentId);
      return knownCommentId;
    } catch (err) {
      if (err.status !== 404) throw err; // deleted by someone: search / recreate below
    }
  }

  const comments = await octokit.paginate(
    'GET /repos/{owner}/{repo}/issues/{issue_number}/comments',
    {
      owner,
      repo,
      issue_number: prNumber,
      per_page: 100,
    },
  );
  const existing = comments.find((c) => isOurs(c, appId));
  if (existing) {
    await update(existing.id);
    return existing.id;
  }
  const { data } = await octokit.request(
    'POST /repos/{owner}/{repo}/issues/{issue_number}/comments',
    {
      owner,
      repo,
      issue_number: prNumber,
      body,
    },
  );
  return data.id;
}
