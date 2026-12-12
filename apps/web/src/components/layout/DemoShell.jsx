import { FlaskConical } from 'lucide-react';
import { Link } from 'react-router-dom';
import Logo from '../Logo.jsx';

/** Public layout for /demo: no session, a permanent "Demo data" banner, a way to sign up. */
export default function DemoShell({ children }) {
  return (
    <div className="min-h-screen">
      <div
        role="note"
        className="flex items-center justify-center gap-2 border-b border-amber-900/60 bg-amber-950/60 px-4 py-2 text-center text-sm text-amber-200"
      >
        <FlaskConical className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          <strong className="font-semibold">Demo data</strong> — a sample repository with made-up
          pull requests. Nothing here is a real project.
        </span>
      </div>
      <header className="border-b border-zinc-800">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Link to="/" aria-label="Faultline home">
            <Logo />
          </Link>
          <div className="flex items-center gap-2">
            <Link
              to="/login"
              className="rounded-lg px-3 py-2 text-sm text-zinc-300 hover:bg-zinc-900"
            >
              Sign in
            </Link>
            <Link
              to="/login?mode=signup"
              className="rounded-lg bg-orange-500 px-3 py-2 text-sm font-medium text-zinc-950 hover:bg-orange-400"
            >
              Get started
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
}
