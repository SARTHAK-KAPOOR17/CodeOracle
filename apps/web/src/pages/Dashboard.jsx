import { Link, useSearchParams } from 'react-router-dom';
import AppLayout from '../components/AppLayout.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { useConnectRepository, useRepos } from '../hooks/useRepos.js';

const INSTALL_MESSAGES = {
  success: { tone: 'ok', text: 'GitHub App installed. Your repositories are listed below.' },
  pending: {
    tone: 'info',
    text: 'Installation received. Repositories will appear once GitHub confirms it.',
  },
  requested: {
    tone: 'info',
    text: 'Installation requested. An organization owner must approve it.',
  },
  failed: { tone: 'error', text: 'Could not complete the installation. Please try again.' },
};

const TONES = {
  ok: 'border-emerald-800 bg-emerald-950/50 text-emerald-200',
  info: 'border-sky-800 bg-sky-950/50 text-sky-200',
  error: 'border-red-800 bg-red-950/50 text-red-200',
};

function ConnectButton() {
  const connect = useConnectRepository();
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => connect.mutate()}
        disabled={connect.isPending}
        className="rounded-md bg-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-orange-500 disabled:opacity-50"
      >
        Connect repository
      </button>
      {connect.isError && (
        <span role="alert" className="text-xs text-red-400">
          Could not start the GitHub installation.
        </span>
      )}
    </div>
  );
}

function RepoRow({ repo }) {
  const last = repo.lastAnalysis;
  return (
    <li>
      <Link
        to={`/repos/${repo.id}`}
        className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-zinc-900"
      >
        <div className="min-w-0">
          <p className="truncate font-medium">{repo.fullName}</p>
          <p className="text-sm text-zinc-500">
            {repo.isPrivate ? 'Private' : 'Public'} · {repo.analysesCount} analyses
          </p>
        </div>
        {last ? (
          <div className="flex shrink-0 items-center gap-2 text-sm text-zinc-400">
            <span>PR #{last.prNumber}</span>
            <StatusBadge status={last.status} />
          </div>
        ) : (
          <span className="shrink-0 text-sm text-zinc-500">No analyses yet</span>
        )}
      </Link>
    </li>
  );
}

export default function Dashboard() {
  const [params] = useSearchParams();
  const notice = INSTALL_MESSAGES[params.get('install')];
  const { data, isLoading, isError } = useRepos();
  const repos = data?.items ?? [];

  return (
    <AppLayout>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Repositories</h1>
        <ConnectButton />
      </div>

      {notice && (
        <p
          role="status"
          className={`mt-6 rounded-md border px-4 py-3 text-sm ${TONES[notice.tone]}`}
        >
          {notice.text}
        </p>
      )}

      <section className="mt-6">
        {isLoading && <p className="text-zinc-400">Loading repositories…</p>}
        {isError && (
          <p role="alert" className="text-red-400">
            Could not load repositories.
          </p>
        )}
        {data && repos.length === 0 && (
          <p className="rounded-md border border-dashed border-zinc-700 px-4 py-10 text-center text-zinc-400">
            No repositories connected yet. Click “Connect repository” to install the GitHub App.
          </p>
        )}
        {repos.length > 0 && (
          <ul className="divide-y divide-zinc-800 rounded-md border border-zinc-800">
            {repos.map((repo) => (
              <RepoRow key={repo.id} repo={repo} />
            ))}
          </ul>
        )}
      </section>
    </AppLayout>
  );
}
