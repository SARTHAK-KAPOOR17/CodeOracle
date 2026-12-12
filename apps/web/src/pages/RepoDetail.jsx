import { ChevronLeft, GitPullRequest } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AnalysesTable from '../components/AnalysesTable.jsx';
import AppShell from '../components/layout/AppShell.jsx';
import { RiskChip, VisibilityBadge } from '../components/ui/Badges.jsx';
import Card from '../components/ui/Card.jsx';
import Pagination from '../components/ui/Pagination.jsx';
import { Skeleton, SkeletonRows } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { useRepoAnalyses } from '../hooks/useRepos.js';
import { ApiError } from '../lib/api.js';

export default function RepoDetail() {
  const { id } = useParams();
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch } = useRepoAnalyses(id, page);
  const notFound = error instanceof ApiError && error.status === 404;

  return (
    <AppShell>
      <Link
        to="/repos"
        className="inline-flex items-center gap-1 text-sm text-zinc-600 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Repositories
      </Link>

      <div className="mt-2 flex flex-wrap items-center gap-3">
        {data ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{data.repo.fullName}</h1>
            <VisibilityBadge isPrivate={data.repo.isPrivate} />
            <RiskChip score={data.repo.avgRisk} />
          </>
        ) : isLoading ? (
          <Skeleton className="h-8 w-64" />
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight">Repository</h1>
        )}
      </div>

      <Card className="mt-6">
        {isLoading && <SkeletonRows label="Loading analyses" />}
        {error && (
          <ErrorState
            title={notFound ? 'Repository not found.' : 'Could not load analyses.'}
            onRetry={notFound ? undefined : refetch}
          />
        )}
        {data && data.items.length === 0 && (
          <EmptyState icon={GitPullRequest} title="No pull requests analyzed yet">
            Open a pull request in this repository to start one.
          </EmptyState>
        )}
        {data && data.items.length > 0 && (
          <>
            <AnalysesTable items={data.items} />
            <Pagination
              page={page}
              pageSize={data.pageSize}
              total={data.total}
              onChange={setPage}
            />
          </>
        )}
      </Card>
    </AppShell>
  );
}
