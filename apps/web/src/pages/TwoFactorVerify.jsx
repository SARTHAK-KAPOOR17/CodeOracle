import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import AuthLayout, {
  FormError,
  inputClass,
  primaryButton,
} from '../components/auth/AuthLayout.jsx';
import CodeInput from '../components/auth/CodeInput.jsx';
import CodeTimer from '../components/auth/CodeTimer.jsx';
import Spinner from '../components/Spinner.jsx';
import { useAuthAction, useLogout, useMe } from '../hooks/useAuth.js';

/** Second step of every sign-in: the live authenticator code, or a one-time recovery code. */
export default function TwoFactorVerify() {
  const navigate = useNavigate();
  const { data: user, isLoading } = useMe();
  const verify = useAuthAction('/api/auth/2fa/verify');
  const logout = useLogout();
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState('');

  if (isLoading) return <Spinner label="Loading…" />;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.twoFactor?.enabled) return <Navigate to="/setup-2fa" replace />;
  if (user.twoFactor.verified) return <Navigate to="/dashboard" replace />;

  const submit = (e) => {
    e.preventDefault();
    verify.mutate(useRecovery ? { recoveryCode: recovery.trim() } : { code }, {
      onSuccess: () => navigate('/dashboard', { replace: true }),
      onError: () => setCode(''),
    });
  };
  const ready = useRecovery ? recovery.trim().length >= 10 : code.length === 6;

  return (
    <AuthLayout
      title="Two-factor authentication"
      subtitle={
        useRecovery
          ? 'Enter one of the recovery codes you saved. Each code works once.'
          : `Open your authenticator app and enter the code for Faultline (${user.email ?? user.login}).`
      }
      footer={
        <button
          type="button"
          onClick={() =>
            logout.mutate(undefined, { onSuccess: () => navigate('/login', { replace: true }) })
          }
          className="text-zinc-600 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
        >
          Sign in with a different account
        </button>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {useRecovery ? (
          <input
            aria-label="Recovery code"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder="xxxxx-xxxxx"
            value={recovery}
            onChange={(e) => setRecovery(e.target.value)}
            className={`${inputClass} text-center font-mono text-lg tracking-widest`}
          />
        ) : (
          <>
            <CodeInput value={code} onChange={setCode} />
            <div className="flex justify-center">
              <CodeTimer />
            </div>
          </>
        )}
        <FormError error={verify.error?.message} />
        <button type="submit" disabled={!ready || verify.isPending} className={primaryButton}>
          {verify.isPending ? 'Verifying…' : 'Verify and sign in'}
        </button>
      </form>
      <button
        type="button"
        onClick={() => {
          setUseRecovery((v) => !v);
          verify.reset();
        }}
        className="mt-4 inline-flex w-full items-center justify-center gap-1.5 text-sm text-zinc-600 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
        {useRecovery ? 'Use the authenticator app instead' : 'Lost your phone? Use a recovery code'}
      </button>
    </AuthLayout>
  );
}
