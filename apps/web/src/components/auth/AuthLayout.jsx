import { Link } from 'react-router-dom';
import Logo from '../Logo.jsx';
import ThemeToggle from '../ThemeToggle.jsx';

/** Centered card used by every sign-in screen. */
export default function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden">
      <div
        aria-hidden="true"
        className="bg-grid pointer-events-none absolute inset-0 animate-fade-in [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]"
      />
      <header className="relative mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <Link to="/" aria-label="Faultline home">
          <Logo />
        </Link>
        <ThemeToggle />
      </header>
      <main
        id="main"
        className="relative flex flex-1 items-start justify-center px-4 pb-16 pt-6 sm:pt-12"
      >
        <div className="w-full max-w-md">
          <div className="animate-scale-in rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl shadow-zinc-900/5 sm:p-8 dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-black/30">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">{subtitle}</p>
            )}
            <div className="mt-6">{children}</div>
          </div>
          {footer && (
            <div className="mt-4 text-center text-sm text-zinc-600 dark:text-zinc-400">
              {footer}
            </div>
          )}
          <p className="mt-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
            <Link to="/legal/terms" className="hover:text-zinc-800 dark:hover:text-zinc-200">
              Terms
            </Link>
            <span aria-hidden="true"> · </span>
            <Link to="/legal/privacy" className="hover:text-zinc-800 dark:hover:text-zinc-200">
              Privacy
            </Link>
            <span aria-hidden="true"> · </span>
            <Link to="/legal/cookies" className="hover:text-zinc-800 dark:hover:text-zinc-200">
              Cookies
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}

export const inputClass =
  'w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-400/30';
export const primaryButton =
  'inline-flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-medium text-zinc-950 shadow-sm shadow-orange-500/20 hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50';
export const secondaryButton =
  'inline-flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-300 dark:border-zinc-700 px-4 py-2.5 text-sm font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800';

export function FormError({ error }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-red-200/60 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300"
    >
      {error}
    </p>
  );
}
