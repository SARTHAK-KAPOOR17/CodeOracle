import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Card, { CardHeader } from '../ui/Card.jsx';
import { useAuthAction } from '../../hooks/useAuth.js';
import { linkGitHubUrl } from '../../lib/api.js';
import { FormError, secondaryButton } from './AuthLayout.jsx';
import CodeInput from './CodeInput.jsx';
import CodeTimer from './CodeTimer.jsx';
import GitHubIcon from './GitHubIcon.jsx';

const GITHUB_MESSAGES = {
  linked: ['ok', 'GitHub account connected. You can now install Faultline on your repositories.'],
  taken: ['error', 'That GitHub account is already connected to another Faultline account.'],
  failed: ['error', 'Connecting GitHub did not complete. Please try again.'],
};

export function TwoFactorCard({ user }) {
  const regenerate = useAuthAction('/api/auth/2fa/recovery-codes');
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const left = user?.twoFactor?.recoveryCodesLeft ?? 0;
  const codes = regenerate.data?.recoveryCodes;

  return (
    <Card>
      <CardHeader title="Two-factor authentication" />
      <div className="space-y-4 p-5 text-sm text-zinc-600 dark:text-zinc-400">
        <p className="flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
          <ShieldCheck
            className="h-4 w-4 text-emerald-700 dark:text-emerald-400"
            aria-hidden="true"
          />
          On: authenticator app (required for every account)
        </p>
        <p>
          Recovery codes left:{' '}
          <span
            className={
              left <= 2 ? 'text-amber-700 dark:text-amber-300' : 'text-zinc-800 dark:text-zinc-200'
            }
          >
            {left}
          </span>
          {left <= 2 && ' — generate new ones soon.'}
        </p>
        {codes ? (
          <div>
            <p className="mb-2 text-zinc-700 dark:text-zinc-300">
              New recovery codes (the old ones no longer work). Save them now:
            </p>
            <ul className="grid grid-cols-2 gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3 font-mono text-zinc-800 dark:text-zinc-200">
              {codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
        ) : open ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              regenerate.mutate({ code }, { onError: () => setCode('') });
            }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-zinc-700 dark:text-zinc-300">
                Enter a current code to confirm
              </span>
              <CodeTimer />
            </div>
            <CodeInput value={code} onChange={setCode} id="regen-code" />
            <FormError error={regenerate.error?.message} />
            <button
              type="submit"
              disabled={code.length !== 6 || regenerate.isPending}
              className={secondaryButton}
            >
              Generate new recovery codes
            </button>
          </form>
        ) : (
          <button type="button" onClick={() => setOpen(true)} className={secondaryButton}>
            Generate new recovery codes
          </button>
        )}
      </div>
    </Card>
  );
}

export function SignInMethodsCard({ user }) {
  const [params] = useSearchParams();
  const message = GITHUB_MESSAGES[params.get('github')];
  return (
    <Card>
      <CardHeader title="Sign-in methods" />
      <div className="space-y-3 p-5 text-sm text-zinc-600 dark:text-zinc-400">
        {message && (
          <p
            role={message[0] === 'ok' ? 'status' : 'alert'}
            className={
              message[0] === 'ok'
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-red-700 dark:text-red-300'
            }
          >
            {message[1]}
          </p>
        )}
        <p className="flex items-center gap-2">
          <GitHubIcon />
          GitHub:{' '}
          {user?.hasGitHub ? (
            <span className="inline-flex items-center gap-1 text-zinc-800 dark:text-zinc-200">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />{' '}
              connected ({user.login})
            </span>
          ) : (
            <span>not connected</span>
          )}
        </p>
        <p>
          Email and password:{' '}
          {user?.hasPassword ? (
            <span className="text-zinc-800 dark:text-zinc-200">{user.email}</span>
          ) : (
            'not set'
          )}
        </p>
        {!user?.hasGitHub && (
          <>
            <p>Connect GitHub to install Faultline on your repositories.</p>
            <a href={linkGitHubUrl} className={secondaryButton}>
              <GitHubIcon /> Connect GitHub account
            </a>
          </>
        )}
      </div>
    </Card>
  );
}
