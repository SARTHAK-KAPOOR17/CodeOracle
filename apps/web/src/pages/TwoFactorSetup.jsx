import { Check, Copy, Download, ShieldCheck, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import AuthLayout, {
  FormError,
  primaryButton,
  secondaryButton,
} from '../components/auth/AuthLayout.jsx';
import CodeInput from '../components/auth/CodeInput.jsx';
import CodeTimer from '../components/auth/CodeTimer.jsx';
import Spinner from '../components/Spinner.jsx';
import { useAuthAction, useMe } from '../hooks/useAuth.js';

function CopyButton({ text, label = 'Copy' }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard?.writeText(text).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
    >
      {done ? (
        <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      {done ? 'Copied' : label}
    </button>
  );
}

function RecoveryCodes({ codes, onDone }) {
  const [saved, setSaved] = useState(false);
  const text = `Faultline recovery codes (each works once)\n\n${codes.join('\n')}\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), {
      href: url,
      download: 'faultline-recovery-codes.txt',
    });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <AuthLayout
      title="Save your recovery codes"
      subtitle="If you lose your phone, each of these codes signs you in once. This is the only time they are shown."
    >
      <ul className="grid grid-cols-2 gap-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 font-mono text-sm text-zinc-800 dark:text-zinc-200">
        {codes.map((c) => (
          <li key={c} className="tabular-nums">
            {c}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        <CopyButton text={text} label="Copy all" />
        <button
          type="button"
          onClick={download}
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <Download className="h-3.5 w-3.5" /> Download
        </button>
      </div>
      <label className="mt-5 flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-orange-500"
        />
        I have stored these codes somewhere safe.
      </label>
      <button type="button" disabled={!saved} onClick={onDone} className={`${primaryButton} mt-5`}>
        Continue to dashboard
      </button>
    </AuthLayout>
  );
}

/** Required 2FA enrollment: scan the QR code, confirm one live code, keep the recovery codes. */
export default function TwoFactorSetup() {
  const navigate = useNavigate();
  const { data: user, isLoading } = useMe();
  const setup = useAuthAction('/api/auth/2fa/setup');
  const enable = useAuthAction('/api/auth/2fa/enable');
  const [code, setCode] = useState('');
  const started = useRef(false);

  const needsSetup = user && !user.twoFactor?.enabled;
  useEffect(() => {
    // Once per visit: a second call would replace the secret behind the QR code on screen.
    if (needsSetup && !started.current) {
      started.current = true;
      setup.mutate({});
    }
  }, [needsSetup, setup]);

  if (enable.data?.recoveryCodes) {
    return (
      <RecoveryCodes
        codes={enable.data.recoveryCodes}
        onDone={() => navigate('/dashboard', { replace: true })}
      />
    );
  }
  if (isLoading) return <Spinner label="Loading…" />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.twoFactor?.enabled) {
    return <Navigate to={user.twoFactor.verified ? '/dashboard' : '/login/2fa'} replace />;
  }

  const data = setup.data;
  const grouped = data?.secret.match(/.{1,4}/g).join(' ');
  const submit = (e) => {
    e.preventDefault();
    enable.mutate({ code });
  };

  return (
    <AuthLayout
      title="Set up two-factor authentication"
      subtitle="Required for every Faultline account. Use any authenticator app: Google Authenticator, Microsoft Authenticator, Authy, 1Password…"
    >
      <ol className="space-y-6">
        <li>
          <p className="flex items-center gap-2 text-sm font-medium text-zinc-800 dark:text-zinc-200">
            <Smartphone
              className="h-4 w-4 text-orange-700 dark:text-orange-400"
              aria-hidden="true"
            />{' '}
            1. Scan this QR code
          </p>
          <div className="mt-3 flex flex-col items-center gap-3">
            {setup.isError ? (
              <FormError error={setup.error.message} />
            ) : data ? (
              <img
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(data.qrSvg)}`}
                alt="QR code for your authenticator app"
                className="h-48 w-48 rounded-lg bg-white p-2"
              />
            ) : (
              <div
                className="h-48 w-48 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800"
                aria-label="Loading QR code"
              />
            )}
            {data && (
              <details className="w-full text-sm text-zinc-600 dark:text-zinc-400">
                <summary className="cursor-pointer text-center hover:text-zinc-800 dark:hover:text-zinc-200">
                  Can&apos;t scan? Enter the key instead
                </summary>
                <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2">
                  <code className="break-all font-mono text-sm text-zinc-800 dark:text-zinc-200">
                    {grouped}
                  </code>
                  <CopyButton text={data.secret} />
                </div>
                <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
                  Time-based, 6 digits, every 30 seconds.
                </p>
              </details>
            )}
          </div>
        </li>
        <li>
          <form onSubmit={submit}>
            <div className="flex items-center justify-between">
              <label
                htmlFor="code"
                className="flex items-center gap-2 text-sm font-medium text-zinc-800 dark:text-zinc-200"
              >
                <ShieldCheck
                  className="h-4 w-4 text-orange-700 dark:text-orange-400"
                  aria-hidden="true"
                />{' '}
                2. Enter the code it shows
              </label>
              <CodeTimer />
            </div>
            <div className="mt-3 space-y-4">
              <CodeInput value={code} onChange={setCode} autoFocus={false} />
              <FormError error={enable.error?.details?.[0]?.message ?? enable.error?.message} />
              <button
                type="submit"
                disabled={code.length !== 6 || enable.isPending || !data}
                className={primaryButton}
              >
                {enable.isPending ? 'Checking…' : 'Turn on two-factor authentication'}
              </button>
            </div>
          </form>
        </li>
      </ol>
      <button
        type="button"
        onClick={() => {
          started.current = false;
          setup.mutate({});
        }}
        className={`${secondaryButton} mt-6 border-transparent text-zinc-600 dark:text-zinc-400`}
      >
        Show a new QR code
      </button>
    </AuthLayout>
  );
}
