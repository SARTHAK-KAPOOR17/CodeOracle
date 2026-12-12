import { ExternalLink, LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { SignInMethodsCard, TwoFactorCard } from '../components/auth/SecuritySettings.jsx';
import ConnectButton from '../components/ConnectButton.jsx';
import DataRightsCard from '../components/DataRightsCard.jsx';
import AppShell from '../components/layout/AppShell.jsx';
import Card, { CardHeader } from '../components/ui/Card.jsx';
import { useLogout, useMe } from '../hooks/useAuth.js';

export default function Settings() {
  const { data: user } = useMe();
  const logout = useLogout();
  const navigate = useNavigate();

  return (
    <AppShell>
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Account" />
          <div className="flex items-center gap-4 p-5">
            {user?.avatarUrl && (
              <img
                src={user.avatarUrl}
                alt=""
                className="h-12 w-12 rounded-full ring-1 ring-zinc-300 dark:ring-zinc-700"
                referrerPolicy="no-referrer"
              />
            )}
            <div className="min-w-0">
              <p className="font-medium">{user?.login}</p>
              <p className="truncate text-sm text-zinc-600 dark:text-zinc-400">
                {user?.email ?? (user?.hasGitHub ? 'Signed in with GitHub' : '')}
              </p>
            </div>
          </div>
        </Card>

        <TwoFactorCard user={user} />
        <SignInMethodsCard user={user} />

        <Card>
          <CardHeader title="GitHub App" />
          <div className="space-y-4 p-5 text-sm text-zinc-600 dark:text-zinc-400">
            <p>
              Faultline only sees the repositories you select when installing the app. Add or remove
              repositories at any time.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <ConnectButton />
              <a
                href="https://github.com/settings/installations"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300 hover:text-orange-700 dark:hover:text-orange-300"
              >
                Manage installations <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </Card>

        <DataRightsCard user={user} />

        <Card className="lg:col-span-2">
          <CardHeader title="Session" />
          <div className="flex flex-wrap items-center justify-between gap-4 p-5 text-sm text-zinc-600 dark:text-zinc-400">
            <p>
              Signing out clears the session cookie on this device. Next time you will need your
              password or GitHub, and a code from your authenticator app.
            </p>
            <button
              type="button"
              onClick={() =>
                logout.mutate(undefined, { onSuccess: () => navigate('/login', { replace: true }) })
              }
              disabled={logout.isPending}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" /> Sign out
            </button>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
