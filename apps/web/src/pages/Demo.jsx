import { Bug, GitPullRequest, Gauge, ShieldCheck } from 'lucide-react';
import AnalysesTable from '../components/AnalysesTable.jsx';
import DemoShell from '../components/layout/DemoShell.jsx';
import { RiskChip, VisibilityBadge } from '../components/ui/Badges.jsx';
import Card, { CardHeader } from '../components/ui/Card.jsx';
import { Skeleton, SkeletonRows } from '../components/ui/Skeleton.jsx';
import StatCard from '../components/ui/StatCard.jsx';
import { ErrorState } from '../components/ui/States.jsx';
import { useDemo } from '../hooks/useDemo.js';
import { ApiError } from '../lib/api.js';

/** Public demo (F4.6): a seeded sample repository, read-only, no login. */
export default function Demo() {
  const { data, isLoading, error, refetch } = useDemo();
  const notSetUp = error instanceof ApiError && error.status === 404;

  return (
    <DemoShell>
      <div className="flex flex-wrap items-center gap-3">
        {data ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{data.repo.fullName}</h1>
            <VisibilityBadge isPrivate={data.repo.isPrivate} />
            <RiskChip score={data.repo.avgRisk} />
          </>
        ) : isLoading ? (
          <Skeleton className="h-8 w-64" />
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight">Demo</h1>
        )}
      </div>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        What Faultline shows for each pull request: a risk score from git history, issues on the
        changed lines, and fixes verified by running the tests.
      </p>

      {error ? (
        <Card className="mt-6">
          <ErrorState
            title={notSetUp ? 'The demo is not available right now.' : 'Could not load the demo.'}
            onRetry={notSetUp ? undefined : refetch}
          />
        </Card>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              index={0}
              icon={GitPullRequest}
              label="Pull requests analyzed"
              value={data?.stats.analyses}
              loading={isLoading}
            />
            <StatCard
              index={1}
              icon={Bug}
              label="Issues found"
              value={data?.stats.issues}
              loading={isLoading}
            />
            <StatCard
              index={2}
              icon={Gauge}
              label="Average risk"
              value={data?.stats.avgRisk ?? '—'}
              hint="0–100, from bug history, churn, test gaps"
              loading={isLoading}
            />
            <StatCard
              index={3}
              icon={ShieldCheck}
              label="Verified fixes"
              value={data?.stats.fixesVerified}
              hint="tests passed in an isolated sandbox"
              loading={isLoading}
            />
          </div>

          <Card className="mt-6">
            <CardHeader title="Pull requests" />
            {isLoading && <SkeletonRows label="Loading analyses" />}
            {data && (
              <AnalysesTable items={data.items} analysisHref={(a) => `/demo/analyses/${a.id}`} />
            )}
          </Card>
        </>
      )}
    </DemoShell>
  );
}
