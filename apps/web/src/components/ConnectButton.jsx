import { Plus } from 'lucide-react';
import { useMe } from '../hooks/useAuth.js';
import { useConnectRepository } from '../hooks/useRepos.js';
import { linkGitHubUrl } from '../lib/api.js';
import GitHubIcon from './auth/GitHubIcon.jsx';

export default function ConnectButton({ className = '' }) {
  const connect = useConnectRepository();
  const { data: user } = useMe();
  // Installations belong to GitHub accounts: an email-only account must connect GitHub first.
  if (user && user.hasGitHub === false) {
    return (
      <a
        href={linkGitHubUrl}
        className={`inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-orange-400 ${className}`}
      >
        <GitHubIcon /> Connect GitHub first
      </a>
    );
  }
  return (
    <div className={`flex flex-col items-end gap-1 ${className}`}>
      <button
        type="button"
        onClick={() => connect.mutate()}
        disabled={connect.isPending}
        className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-orange-400 disabled:opacity-50"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Connect repository
      </button>
      {connect.isError && (
        <span role="alert" className="text-xs text-red-700 dark:text-red-400">
          Could not start the GitHub installation.
        </span>
      )}
    </div>
  );
}
