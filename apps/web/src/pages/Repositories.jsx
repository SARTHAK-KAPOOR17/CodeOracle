import { FolderGit2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import ConnectButton from '../components/ConnectButton.jsx';
import InstallNotice from '../components/InstallNotice.jsx';
import AppShell from '../components/layout/AppShell.jsx';
import { RiskChip, StatusBadge, VisibilityBadge } from '../components/ui/Badges.jsx';
import Card from '../components/ui/Card.jsx';
import { Skeleton } from '../components/ui/Skeleton.jsx';
import { EmptyState, ErrorState } from '../components/ui/States.jsx';
import { useRepos } from '../hooks/useRepos.js';
import { timeAgo } from '../lib/format.js';
import { stagger } from '../lib/motion.js';

function RepoCard({ repo, index = 0 }) {
  const last = repo.lastAnalysis;
  return (
    <Link
      to={`/repos/${repo.id}`}
      style={stagger(index, 60)}
      className="lift group flex animate-fade-up flex-col gap-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-4 hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-white dark:hover:bg-zinc-900"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 truncate font-medium text-zinc-900 dark:text-zinc-100 group-hover:text-orange-700 dark:group-hover:text-orange-300">
          {repo.fullName}
        </p>
        <VisibilityBadge isPrivate={repo.isPrivate} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
        <RiskChip score={repo.avgRisk} />
        <span>
          {repo.analysesCount} {repo.analysesCount === 1 ? 'analysis' : 'analyses'}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-zinc-200 dark:border-zinc-800 pt-3 text-xs text-zinc-500 dark:text-zinc-400">
        {last ? (
          <>
            <span>
              PR #{last.prNumber} · {timeAgo(last.createdAt)}
            </span>
            <StatusBadge status={last.status} />
          </>
        ) : (
          <span>No analyses yet</span>
        )}
      </div>
    </Link>
  );
}

export default function Repositories() {
  const { data, isLoading, isError, refetch } = useRepos();
  const repos = data?.items ?? [];

  return (
    <AppShell>
      <InstallNotice />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Repositories</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Repositories where the Faultline app is installed.
          </p>
        </div>
        <ConnectButton />
      </div>

      <div className="mt-6">
        {isLoading && (
          <div
            role="status"
            aria-label="Loading repositories"
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
          >
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-36" />
            ))}
          </div>
        )}
        {isError && (
          <Card>
            <ErrorState message="Could not load repositories." onRetry={refetch} />
          </Card>
        )}
        {data && repos.length === 0 && (
          <Card>
            <EmptyState
              icon={FolderGit2}
              title="No repositories connected yet"
              action={<ConnectButton />}
            >
              Install the GitHub App on the repositories you want reviewed. Every new pull request
              is analyzed automatically.
            </EmptyState>
          </Card>
        )}
        {repos.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {repos.map((repo, i) => (
              <RepoCard key={repo.id} repo={repo} index={i} />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
