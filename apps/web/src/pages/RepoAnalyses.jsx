import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AppLayout from '../components/AppLayout.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { useRepoAnalyses } from '../hooks/useRepos.js';
import { ApiError } from '../lib/api.js';

function formatDuration(ms) {
  if (typeof ms !== 'number') return '—';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function AnalysisRow({ a }) {
  return (
    <tr className="border-t border-zinc-800">
      <td className="px-4 py-3 align-top">
        {a.prUrl ? (
          <a href={a.prUrl} target="_blank" rel="noreferrer" className="hover:underline">
            #{a.prNumber}
          </a>
        ) : (
          `#${a.prNumber}`
        )}
      </td>
      <td className="px-4 py-3 align-top">
        <p className="font-medium">{a.prTitle ?? 'Untitled pull request'}</p>
        <p className="text-xs text-zinc-500">
          {a.prAuthor ?? 'unknown'} · <code>{a.headSha.slice(0, 7)}</code>
        </p>
        {a.status === 'failed' && a.error && <p className="mt-1 text-xs text-red-400">{a.error}</p>}
      </td>
      <td className="px-4 py-3 align-top">
        <StatusBadge status={a.status} />
      </td>
      <td className="px-4 py-3 align-top text-zinc-400">{formatDuration(a.durationMs)}</td>
      <td className="px-4 py-3 align-top text-zinc-400">
        {new Date(a.createdAt).toLocaleString()}
      </td>
    </tr>
  );
}

export default function RepoAnalyses() {
  const { id } = useParams();
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useRepoAnalyses(id, page);
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <AppLayout>
      <Link to="/dashboard" className="text-sm text-zinc-400 hover:text-zinc-200">
        ← Repositories
      </Link>
      <h1 className="mt-2 text-2xl font-semibold">{data?.repo.fullName ?? 'Repository'}</h1>

      <section className="mt-6">
        {isLoading && <p className="text-zinc-400">Loading analyses…</p>}
        {error && (
          <p role="alert" className="text-red-400">
            {error instanceof ApiError && error.status === 404
              ? 'Repository not found.'
              : 'Could not load analyses.'}
          </p>
        )}
        {data && data.items.length === 0 && (
          <p className="rounded-md border border-dashed border-zinc-700 px-4 py-10 text-center text-zinc-400">
            No pull requests analyzed yet. Open a PR in this repository to start one.
          </p>
        )}
        {data && data.items.length > 0 && (
          <div className="overflow-x-auto rounded-md border border-zinc-800">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-zinc-500">
                <tr>
                  <th className="px-4 py-2 font-medium">PR</th>
                  <th className="px-4 py-2 font-medium">Title</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Duration</th>
                  <th className="px-4 py-2 font-medium">Created</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => (
                  <AnalysisRow key={a.id} a={a} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && totalPages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-3 text-sm">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="rounded-md border border-zinc-700 px-3 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="text-zinc-400">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-md border border-zinc-700 px-3 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        )}
      </section>
    </AppLayout>
  );
}
