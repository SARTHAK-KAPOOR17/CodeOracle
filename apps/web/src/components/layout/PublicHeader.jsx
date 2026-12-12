import { Link } from 'react-router-dom';
import { useMe } from '../../hooks/useAuth.js';
import Logo from '../Logo.jsx';
import ThemeToggle from '../ThemeToggle.jsx';

/** Top bar for public pages (landing, legal): logo, theme switch, sign-in links. */
export default function PublicHeader() {
  const { data: user } = useMe();
  return (
    <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/80 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/80">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link to="/" aria-label="Faultline home">
          <Logo />
        </Link>
        <nav aria-label="Site" className="flex items-center gap-2 text-sm sm:gap-4">
          <Link
            to="/demo"
            className="hidden rounded-md px-2 py-1 text-zinc-600 hover:text-zinc-900 sm:inline dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            Demo
          </Link>
          <ThemeToggle />
          {user ? (
            <Link
              to="/dashboard"
              className="rounded-lg bg-zinc-900 px-3.5 py-2 font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              Dashboard
            </Link>
          ) : (
            <>
              <Link
                to="/login"
                className="rounded-md px-2 py-1 text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                Sign in
              </Link>
              <Link
                to="/login?mode=signup"
                className="rounded-lg bg-orange-500 px-3.5 py-2 font-medium text-zinc-950 shadow-sm shadow-orange-500/20 hover:bg-orange-400"
              >
                Create account
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
