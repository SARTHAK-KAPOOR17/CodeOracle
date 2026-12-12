import { RefreshCw } from 'lucide-react';
import { useParams } from 'react-router-dom';
import AnalysisView from '../components/AnalysisView.jsx';
import AppShell from '../components/layout/AppShell.jsx';
import { useAnalysis, useRerunAnalysis } from '../hooks/useAnalyses.js';
import { ApiError } from '../lib/api.js';

export { groupByFile } from '../components/AnalysisView.jsx';

function RerunButton({ id, status }) {
  const rerun = useRerunAnalysis(id);
  const busy = status === 'queued' || status === 'running';
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => rerun.mutate()}
        disabled={busy || rerun.isPending}
        className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-sm text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
      >
        <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
        {busy ? 'Analyzing…' : 'Re-run'}
      </button>
      {rerun.isError && (
        <span role="alert" className="text-xs text-red-700 dark:text-red-400">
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
  const query = useAnalysis(id);
  return (
    <AppShell>
      <AnalysisView
        query={query}
        repoHref={(repo) => `/repos/${repo.id}`}
        actions={(a) => <RerunButton id={a.id} status={a.status} />}
      />
    </AppShell>
  );
}
