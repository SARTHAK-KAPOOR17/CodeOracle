import { ChevronLeft, Clock, Coins, Cpu, ExternalLink, FileCode, ShieldCheck } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import FixList from './FixList.jsx';
import IssueCard from './IssueCard.jsx';
import RiskBreakdown from './RiskBreakdown.jsx';
import RiskGauge from './RiskGauge.jsx';
import { SEVERITY_STYLES, StatusBadge } from './ui/Badges.jsx';
import Card, { CardHeader } from './ui/Card.jsx';
import { Skeleton, SkeletonRows } from './ui/Skeleton.jsx';
import { EmptyState, ErrorState } from './ui/States.jsx';
import { ApiError } from '../lib/api.js';
import { formatDuration, formatNumber, formatUsd, shortSha, timeAgo } from '../lib/format.js';

const RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const TOOL_STYLE = {
  ok: 'text-emerald-700 dark:text-emerald-300',
  skipped: 'text-zinc-500 dark:text-zinc-400',
  failed: 'text-red-700 dark:text-red-300',
  timeout: 'text-amber-700 dark:text-amber-300',
};

/** Issues grouped by file; files with the most severe issue first. */
export function groupByFile(issues) {
  const groups = new Map();
  for (const issue of issues) {
    if (!groups.has(issue.file)) groups.set(issue.file, []);
    groups.get(issue.file).push(issue);
  }
  return [...groups.entries()]
    .map(([file, items]) => ({
      file,
      items: items.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.lineStart - b.lineStart),
    }))
    .sort(
      (a, b) =>
        RANK[a.items[0].severity] - RANK[b.items[0].severity] || a.file.localeCompare(b.file),
    );
}

function Meta({ icon: Icon, label, value }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <Icon className="h-4 w-4 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
      <span className="text-zinc-500 dark:text-zinc-400">{label}</span>
      <span className="tabular-nums text-zinc-800 dark:text-zinc-200">{value}</span>
    </div>
  );
}

/**
 * One analysis: header with risk gauge, risk breakdown, tool status, fixes and issues by file.
 * Shared by the signed-in page and the public demo; the caller supplies the layout, the link
 * back to the repository and any actions (Re-run).
 */
export default function AnalysisView({ query, repoHref, actions }) {
  const { data, isLoading, error, refetch } = query;
  const groups = useMemo(() => groupByFile(data?.issues ?? []), [data]);
  const notFound = error instanceof ApiError && error.status === 404;

  if (error) {
    return (
      <Card>
        <ErrorState
          title={notFound ? 'Analysis not found.' : 'Could not load this analysis.'}
          onRetry={notFound ? undefined : refetch}
        />
      </Card>
    );
  }

  const a = data?.analysis;
  const tokens = a?.llmTokens ? (a.llmTokens.input ?? 0) + (a.llmTokens.output ?? 0) : null;

  return (
    <>
      {data ? (
        <Link
          to={repoHref(data.repo)}
          className="inline-flex items-center gap-1 text-sm text-zinc-600 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> {data.repo.fullName}
        </Link>
      ) : (
        <Skeleton className="h-5 w-40" />
      )}

      <Card className="mt-3 p-4 sm:p-6">
        {isLoading ? (
          <div role="status" aria-label="Loading analysis" className="space-y-3">
            <Skeleton className="h-7 w-2/3" />
            <Skeleton className="h-5 w-1/3" />
          </div>
        ) : (
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={a.status} />
                <span className="font-mono text-sm text-zinc-500 dark:text-zinc-400">
                  #{a.prNumber} · {shortSha(a.headSha)}
                </span>
              </div>
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                {a.prUrl?.startsWith('https://') ? (
                  <a
                    href={a.prUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 hover:text-orange-700 dark:hover:text-orange-300"
                  >
                    {a.prTitle ?? 'Untitled pull request'}
                    <ExternalLink className="h-4 w-4 shrink-0" aria-label="Open on GitHub" />
                  </a>
                ) : (
                  (a.prTitle ?? 'Untitled pull request')
                )}
              </h1>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                by {a.prAuthor ?? 'unknown'} · {timeAgo(a.createdAt)}
              </p>
              <div className="flex flex-wrap gap-x-5 gap-y-2 pt-2">
                <Meta icon={Clock} label="Duration" value={formatDuration(a.durationMs)} />
                <Meta icon={Cpu} label="Tokens" value={tokens ? formatNumber(tokens) : '—'} />
                <Meta icon={Coins} label="Cost" value={formatUsd(a.costUsd)} />
              </div>
              {a.status === 'failed' && a.error && (
                <p
                  role="alert"
                  className="rounded-md bg-red-50 dark:bg-red-950/60 px-3 py-2 text-sm text-red-700 dark:text-red-300"
                >
                  {a.error}
                </p>
              )}
              {a.status === 'completed' && a.error && (
                <p className="rounded-md bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
                  {a.error}
                </p>
              )}
            </div>
            <div className="flex items-center justify-between gap-6 md:flex-col md:items-end">
              <RiskGauge score={a.riskScore} />
              {actions?.(a)}
            </div>
          </div>
        )}
      </Card>

      {typeof a?.riskScore === 'number' && (
        <RiskBreakdown
          breakdown={a.riskBreakdown}
          reasons={a.riskReasons}
          history={a.riskHistory}
        />
      )}

      {a?.tools?.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2 text-xs" aria-label="Tool status">
          {a.tools.map((t) => (
            <span
              key={t.name}
              title={t.error ?? undefined}
              className="rounded-full border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 px-2.5 py-1"
            >
              <span className="text-zinc-600 dark:text-zinc-400">{t.name}</span>{' '}
              <span className={TOOL_STYLE[t.status] ?? 'text-zinc-700 dark:text-zinc-300'}>
                {t.status}
              </span>
            </span>
          ))}
        </div>
      )}

      <FixList fixes={data?.fixes} />

      <Card className="mt-6">
        <CardHeader title={`Issues${data ? ` (${data.issues.length})` : ''}`}>
          {a?.counts && (
            <p className="mt-1 flex flex-wrap gap-3 text-xs text-zinc-500 dark:text-zinc-400">
              {['critical', 'high', 'medium', 'low'].map((s) => (
                <span key={s} className={SEVERITY_STYLES[s].text}>
                  {a.counts[s] ?? 0} {s}
                </span>
              ))}
            </p>
          )}
        </CardHeader>
        {isLoading && <SkeletonRows label="Loading issues" />}
        {data && groups.length === 0 && (
          <EmptyState icon={ShieldCheck} title="No issues found">
            {a.status === 'completed'
              ? 'Nothing was flagged on the lines changed in this pull request.'
              : 'Issues will appear here when the analysis finishes.'}
          </EmptyState>
        )}
        {groups.map((group) => (
          <details
            key={group.file}
            open
            className="group border-t border-zinc-200 dark:border-zinc-800 first:border-t-0"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2 bg-zinc-50 dark:bg-zinc-900/70 px-4 py-2.5 sm:px-5">
              <FileCode className="h-4 w-4 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
              <span className="min-w-0 truncate font-mono text-sm text-zinc-800 dark:text-zinc-200">
                {group.file}
              </span>
              <span className="ml-auto text-xs text-zinc-500 dark:text-zinc-400">
                {group.items.length}
              </span>
            </summary>
            <ul className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
              {group.items.map((issue) => (
                <IssueCard key={issue.id} issue={issue} />
              ))}
            </ul>
          </details>
        ))}
      </Card>
    </>
  );
}
