import { FolderGit2, LayoutDashboard, LogOut, Menu, Settings, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useLogout, useMe } from '../../hooks/useAuth.js';
import Logo from '../Logo.jsx';
import ThemeToggle from '../ThemeToggle.jsx';

const NAV = [
  { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { to: '/repos', label: 'Repositories', icon: FolderGit2 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function NavItems({ onNavigate }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5 p-3">
      <p className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        Workspace
      </p>
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={onNavigate}
          className={({ isActive }) =>
            `group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
              isActive
                ? 'bg-orange-50 text-orange-900 dark:bg-orange-500/10 dark:text-orange-100'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100'
            }`
          }
        >
          {({ isActive }) => (
            <>
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-1.5 left-0 w-0.5 origin-center animate-[grow-y_0.35s_var(--ease-out-expo)_both] rounded-full bg-orange-500"
                />
              )}
              <Icon
                className={`h-4 w-4 transition-transform duration-200 group-hover:scale-110 ${isActive ? 'text-orange-600 dark:text-orange-400' : ''}`}
                aria-hidden="true"
              />
              {label}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

function SidebarFooter() {
  return (
    <div className="mt-auto border-t border-zinc-200 p-4 text-xs text-zinc-500 dark:text-zinc-400 dark:border-zinc-800">
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Link to="/legal/privacy" className="hover:text-zinc-800 dark:hover:text-zinc-200">
          Privacy
        </Link>
        <Link to="/legal/terms" className="hover:text-zinc-800 dark:hover:text-zinc-200">
          Terms
        </Link>
        <Link to="/legal/ai" className="hover:text-zinc-800 dark:hover:text-zinc-200">
          AI disclosure
        </Link>
      </div>
    </div>
  );
}

/** Authenticated layout: sidebar (drawer on mobile) + top bar with theme, user and logout. */
export default function AppShell({ children }) {
  const { data: user } = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const menuButton = useRef(null);
  const closeButton = useRef(null);
  const drawer = useRef(null);

  useEffect(() => setOpen(false), [location.pathname]);

  // Mobile drawer: focus moves in, Escape closes it, focus returns to the menu button.
  useEffect(() => {
    if (!open) return undefined;
    const opener = menuButton.current;
    closeButton.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
      if (e.key !== 'Tab' || !drawer.current) return;
      // Keep Tab inside the open drawer (it is modal).
      const items = drawer.current.querySelectorAll('a[href], button:not([tabindex="-1"])');
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, [open]);

  const onLogout = () =>
    logout.mutate(undefined, { onSuccess: () => navigate('/', { replace: true }) });

  return (
    <div className="min-h-screen bg-zinc-50/70 lg:pl-64 dark:bg-zinc-950">
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-zinc-200 bg-white lg:flex dark:border-zinc-800 dark:bg-zinc-950">
        <Link
          to="/dashboard"
          className="flex h-16 items-center border-b border-zinc-200 px-5 dark:border-zinc-800"
        >
          <Logo />
        </Link>
        <NavItems />
        <SidebarFooter />
      </aside>

      {open && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
        >
          <button
            type="button"
            aria-label="Close menu"
            tabIndex={-1}
            className="absolute inset-0 animate-fade-in bg-zinc-900/40 backdrop-blur-sm dark:bg-black/60"
            onClick={() => setOpen(false)}
          />
          <aside
            ref={drawer}
            className="relative flex h-full w-72 animate-slide-in-left flex-col border-r border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-950"
          >
            <div className="flex h-16 items-center justify-between border-b border-zinc-200 px-5 dark:border-zinc-800">
              <Logo />
              <button
                ref={closeButton}
                type="button"
                aria-label="Close menu"
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <NavItems onNavigate={() => setOpen(false)} />
            <SidebarFooter />
          </aside>
        </div>
      )}

      <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-zinc-200 bg-white/80 px-4 backdrop-blur-md sm:px-6 dark:border-zinc-800 dark:bg-zinc-950/80">
        <div className="flex items-center gap-2">
          <button
            ref={menuButton}
            type="button"
            aria-label="Open menu"
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className="rounded-md p-1.5 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 lg:hidden dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <Link to="/dashboard" className="lg:hidden">
            <Logo />
          </Link>
        </div>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <span
            aria-hidden="true"
            className="hidden h-6 w-px bg-zinc-200 sm:block dark:bg-zinc-800"
          />
          {user?.avatarUrl && (
            <img
              src={user.avatarUrl}
              alt=""
              className="h-8 w-8 rounded-full ring-2 ring-white dark:ring-zinc-900"
              referrerPolicy="no-referrer"
            />
          )}
          <span className="hidden text-sm font-medium text-zinc-700 sm:inline dark:text-zinc-300">
            {user?.login}
          </span>
          <button
            type="button"
            onClick={onLogout}
            disabled={logout.isPending}
            className="press inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-sm text-zinc-700 shadow-sm hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-transparent dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Log out</span>
          </button>
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-6xl px-4 py-6 outline-none sm:px-6 sm:py-8"
      >
        {/* Re-keyed per page so each route fades in. */}
        <div key={location.pathname} className="animate-fade-up">
          {children}
        </div>
      </main>
    </div>
  );
}
