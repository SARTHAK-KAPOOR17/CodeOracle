import { lazy, Suspense } from 'react';
import { Activity, Bug, FolderGit2, GitPullRequest, Gauge } from 'lucide-react';
import AnalysesTable from '../components/AnalysesTable.jsx';
import ConnectButton from '../components/ConnectButton.jsx';
import InstallNotice from '../components/InstallNotice.jsx';
import AppShell from '../components/layout/AppShell.jsx';
import { SEVERITY_STYLES } from '../components/ui/Badges.jsx';
import Card, { CardHeader } from '../components/ui/Card.jsx';
import { SkeletonRows } from '../components/ui/Skeleton.jsx';
import StatCard from '../components/ui/StatCard.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { useOverviewStats } from '../hooks/useAnalyses.js';
import { formatNumber, formatUsd } from '../lib/format.js';

// Recharts is large; load it only when the chart renders.
const RiskTrendChart = lazy(() => import('../components/charts/RiskTrendChart.jsx'));

function SeverityBreakdown({ issues }) {
  return (
    <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
      {['critical', 'high', 'medium', 'low'].map((s) => (
        <li key={s} className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
          <span className={`h-2 w-2 rounded-full ${SEVERITY_STYLES[s].dot}`} aria-hidden="true" />
          <span className="capitalize">{s}</span>
          <span className="ml-auto tabular-nums text-zinc-800 dark:text-zinc-200">
            {issues?.[s] ?? 0}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function Overview() {
  const { data, isLoading, isError, refetch } = useOverviewStats();
  const hasRisk = data?.riskOverTime?.some((d) => typeof d.avgRisk === 'number');

  return (
    <AppShell>
      <InstallNotice />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Pull request analyses across your repositories.
          </p>
        </div>
        <ConnectButton />
      </div>

      {isError ? (
        <Card className="mt-6">
          <ErrorState message="Could not load your overview." onRetry={refetch} />
        </Card>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              index={0}
              icon={FolderGit2}
              label="Repositories"
              value={data?.repos}
              loading={isLoading}
            />
            <StatCard
              index={1}
              icon={GitPullRequest}
              label="PRs analyzed"
              value={data?.prsAnalyzed}
              hint={data ? `${data.analyses} analyses · ${data.failed} failed` : null}
              loading={isLoading}
            />
            <StatCard
              index={2}
              icon={Bug}
              label="Issues found"
              value={data?.issues.total}
              loading={isLoading}
            >
              {data && <SeverityBreakdown issues={data.issues} />}
            </StatCard>
            <StatCard
              index={3}
              icon={Gauge}
              label="Average risk"
              value={data?.avgRisk ?? '—'}
              hint={
                data
                  ? `LLM: ${formatNumber(data.llm.inputTokens + data.llm.outputTokens)} tokens · ${formatUsd(data.llm.costUsd)}`
                  : null
              }
              loading={isLoading}
            />
          </div>

          <Card className="mt-6">
            <CardHeader title="Risk over time">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Average risk score per day, last 30 days
              </p>
            </CardHeader>
            <div className="p-4">
              {isLoading ? (
                <SkeletonRows rows={3} label="Loading chart" />
              ) : hasRisk ? (
                <Suspense fallback={<SkeletonRows rows={3} label="Loading chart" />}>
                  <RiskTrendChart data={data.riskOverTime} />
                </Suspense>
              ) : (
                <EmptyState icon={Activity} title="No risk scores yet">
                  Risk scores appear here once analyses have been scored.
                </EmptyState>
              )}
            </div>
          </Card>

          <Card className="mt-6">
            <CardHeader title="Recent analyses" />
            {isLoading ? (
              <SkeletonRows label="Loading analyses" />
            ) : data.recent.length ? (
              <AnalysesTable items={data.recent} showRepo />
            ) : (
              <EmptyState icon={GitPullRequest} title="No analyses yet">
                Connect a repository and open a pull request — Faultline reviews it automatically.
              </EmptyState>
            )}
          </Card>
        </>
      )}
    </AppShell>
  );
}
