import { FileText, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import AuthLayout, { FormError, primaryButton } from '../components/auth/AuthLayout.jsx';
import Spinner from '../components/Spinner.jsx';
import { useAuthAction, useMe } from '../hooks/useAuth.js';

const link = 'font-medium text-orange-700 underline underline-offset-2 dark:text-orange-300';

/** Accept the current Terms + Privacy Policy: GitHub sign-ups, and after the terms change. */
export default function AcceptTerms() {
  const { data: user, isLoading, isError } = useMe();
  const accept = useAuthAction('/api/auth/terms/accept');
  const navigate = useNavigate();
  const [checked, setChecked] = useState(false);

  if (isLoading) return <Spinner label="Loading…" />;
  if (isError || !user) return <Navigate to="/login" replace />;
  if (user.terms?.accepted && !accept.isPending) return <Navigate to="/dashboard" replace />;

  const updated = Boolean(user.terms?.acceptedAt);
  const submit = (e) => {
    e.preventDefault();
    accept.mutate(
      { accept: true, version: user.terms.version },
      { onSuccess: () => navigate('/dashboard', { replace: true }) },
    );
  };

  return (
    <AuthLayout
      title={updated ? 'Our terms have changed' : 'One last step'}
      subtitle={
        updated
          ? 'Please review and accept the updated terms to keep using the dashboard.'
          : 'Please review and accept our terms to start using Faultline.'
      }
    >
      <ul className="space-y-2">
        {[
          { to: '/legal/terms', label: 'Terms of Service', icon: FileText },
          { to: '/legal/privacy', label: 'Privacy Policy', icon: ShieldCheck },
        ].map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link
              to={to}
              target="_blank"
              className="flex items-center gap-3 rounded-lg border border-zinc-200 px-3 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-800/60"
            >
              <Icon className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
              {label}
              <span className="ml-auto text-xs font-normal text-zinc-500 dark:text-zinc-400">
                Opens in a new tab
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="mt-5 space-y-4">
        <div className="flex items-start gap-2.5">
          <input
            id="accept"
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-orange-500"
          />
          <label htmlFor="accept" className="text-sm leading-5 text-zinc-700 dark:text-zinc-300">
            I have read and agree to the{' '}
            <Link to="/legal/terms" target="_blank" className={link}>
              Terms of Service
            </Link>{' '}
            and the{' '}
            <Link to="/legal/privacy" target="_blank" className={link}>
              Privacy Policy
            </Link>
            .
          </label>
        </div>
        <FormError error={accept.error?.message} />
        <button type="submit" disabled={!checked || accept.isPending} className={primaryButton}>
          {accept.isPending ? 'Saving…' : 'Accept and continue'}
        </button>
        <p className="text-center text-xs leading-5 text-zinc-500 dark:text-zinc-400">
          Don&apos;t agree? You can still{' '}
          <Link to="/settings#your-data" className="underline underline-offset-2">
            download or delete your data
          </Link>
          .
        </p>
      </form>
    </AuthLayout>
  );
}
