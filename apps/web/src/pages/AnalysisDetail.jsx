import {
  ChevronLeft,
  Clock,
  Coins,
  Cpu,
  ExternalLink,
  FileCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import IssueCard from '../components/IssueCard.jsx';
import AppShell from '../components/layout/AppShell.jsx';
import RiskBreakdown from '../components/RiskBreakdown.jsx';
import RiskGauge from '../components/RiskGauge.jsx';
import { SEVERITY_STYLES, StatusBadge } from '../components/ui/Badges.jsx';
import Card, { CardHeader } from '../components/ui/Card.jsx';
import { Skeleton, SkeletonRows } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { useAnalysis, useRerunAnalysis } from '../hooks/useAnalyses.js';
import { ApiError } from '../lib/api.js';
import { formatDuration, formatNumber, formatUsd, shortSha, timeAgo } from '../lib/format.js';

const RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const TOOL_STYLE = {
  ok: 'text-emerald-300',
  skipped: 'text-zinc-500',
  failed: 'text-red-300',
  timeout: 'text-amber-300',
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
      <Icon className="h-4 w-4 text-zinc-500" aria-hidden="true" />
      <span className="text-zinc-500">{label}</span>
      <span className="tabular-nums text-zinc-200">{value}</span>
    </div>
  );
}

function RerunButton({ id, status }) {
  const rerun = useRerunAnalysis(id);
  const busy = status === 'queued' || status === 'running';
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => rerun.mutate()}
        disabled={busy || rerun.isPending}
        className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-3 py-2 text-sm text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
      >
        <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
        {busy ? 'Analyzing…' : 'Re-run'}
      </button>
      {rerun.isError && (
        <span role="alert" className="text-xs text-red-400">
          {rerun.error instanceof ApiError && rerun.error.status === 409
            ? 'Already queued or running.'
            : 'Could not start a re-run.'}
        </span>
      )}
    </div>
  );
}

export default function AnalysisDetail() {
  const { id } = useParams();
  const { data, isLoading, error, refetch } = useAnalysis(id);
  const groups = useMemo(() => groupByFile(data?.issues ?? []), [data]);
  const notFound = error instanceof ApiError && error.status === 404;

  if (error) {
    return (
      <AppShell>
        <Card>
          <ErrorState
            title={notFound ? 'Analysis not found.' : 'Could not load this analysis.'}
            onRetry={notFound ? undefined : refetch}
          />
        </Card>
      </AppShell>
    );
  }

  const a = data?.analysis;
  const tokens = a?.llmTokens ? (a.llmTokens.input ?? 0) + (a.llmTokens.output ?? 0) : null;

  return (
    <AppShell>
      {data ? (
        <Link
          to={`/repos/${data.repo.id}`}
          className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-200"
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
                <span className="font-mono text-sm text-zinc-500">
                  #{a.prNumber} · {shortSha(a.headSha)}
                </span>
              </div>
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                {a.prUrl?.startsWith('https://') ? (
                  <a
                    href={a.prUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 hover:text-orange-300"
                  >
                    {a.prTitle ?? 'Untitled pull request'}
                    <ExternalLink className="h-4 w-4 shrink-0" aria-label="Open on GitHub" />
                  </a>
                ) : (
                  (a.prTitle ?? 'Untitled pull request')
                )}
              </h1>
              <p className="text-sm text-zinc-500">
                by {a.prAuthor ?? 'unknown'} · {timeAgo(a.createdAt)}
              </p>
              <div className="flex flex-wrap gap-x-5 gap-y-2 pt-2">
                <Meta icon={Clock} label="Duration" value={formatDuration(a.durationMs)} />
                <Meta icon={Cpu} label="Tokens" value={tokens ? formatNumber(tokens) : '—'} />
                <Meta icon={Coins} label="Cost" value={formatUsd(a.costUsd)} />
              </div>
              {a.status === 'failed' && a.error && (
                <p role="alert" className="rounded-md bg-red-950/60 px-3 py-2 text-sm text-red-300">
                  {a.error}
                </p>
              )}
              {a.status === 'completed' && a.error && (
                <p className="rounded-md bg-amber-950/50 px-3 py-2 text-sm text-amber-200">
                  {a.error}
                </p>
              )}
            </div>
            <div className="flex items-center justify-between gap-6 md:flex-col md:items-end">
              <RiskGauge score={a.riskScore} />
              <RerunButton id={a.id} status={a.status} />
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
              className="rounded-full border border-zinc-800 bg-zinc-900/60 px-2.5 py-1"
            >
              <span className="text-zinc-400">{t.name}</span>{' '}
              <span className={TOOL_STYLE[t.status] ?? 'text-zinc-300'}>{t.status}</span>
            </span>
          ))}
        </div>
      )}

      <Card className="mt-6">
        <CardHeader title={`Issues${data ? ` (${data.issues.length})` : ''}`}>
          {a?.counts && (
            <p className="mt-1 flex flex-wrap gap-3 text-xs text-zinc-500">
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
            className="group border-t border-zinc-800 first:border-t-0"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2 bg-zinc-900/70 px-4 py-2.5 sm:px-5">
              <FileCode className="h-4 w-4 text-zinc-500" aria-hidden="true" />
              <span className="min-w-0 truncate font-mono text-sm text-zinc-200">{group.file}</span>
              <span className="ml-auto text-xs text-zinc-500">{group.items.length}</span>
            </summary>
            <ul className="divide-y divide-zinc-800/70">
              {group.items.map((issue) => (
                <IssueCard key={issue.id} issue={issue} />
              ))}
            </ul>
          </details>
        ))}
      </Card>
    </AppShell>
  );
}
