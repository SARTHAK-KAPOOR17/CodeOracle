import { Link, useNavigate } from 'react-router-dom';
import { useLogout, useMe } from '../hooks/useAuth.js';

/** Authenticated page shell: header with user + logout. */
export default function AppLayout({ children }) {
  const { data: user } = useMe();
  const logout = useLogout();
  const navigate = useNavigate();

  const onLogout = () =>
    logout.mutate(undefined, { onSuccess: () => navigate('/', { replace: true }) });

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-3 sm:px-8">
        <Link to="/dashboard" className="font-semibold">
          Faultline
        </Link>
        <div className="flex items-center gap-3">
          {user?.avatarUrl && (
            <img
              src={user.avatarUrl}
              alt=""
              className="h-8 w-8 rounded-full"
              referrerPolicy="no-referrer"
            />
          )}
          <span className="text-sm text-zinc-300">{user?.login}</span>
          <button
            type="button"
            onClick={onLogout}
            disabled={logout.isPending}
            className="rounded-md border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
          >
            Log out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-10">{children}</main>
    </div>
  );
}
