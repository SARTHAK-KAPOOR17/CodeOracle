import { Link } from 'react-router-dom';
import { COMPANY, LEGAL_PAGES } from '../../legal/company.js';
import Logo from '../Logo.jsx';

/** Footer for public pages: legal links and business contact details. */
export default function SiteFooter() {
  return (
    <footer className="border-t border-zinc-200 bg-zinc-50/60 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-[1.2fr_2fr] sm:px-6">
        <div>
          <Logo />
          <p className="mt-3 max-w-xs text-sm text-zinc-600 dark:text-zinc-400">
            Pre-merge review for GitHub pull requests.
          </p>
          <address className="mt-4 text-sm not-italic text-zinc-600 dark:text-zinc-400">
            {COMPANY.name}
            <br />
            {COMPANY.address}
            <br />
            <a
              href={`mailto:${COMPANY.email}`}
              className="underline decoration-zinc-300 underline-offset-2 hover:text-zinc-900 dark:decoration-zinc-700 dark:hover:text-zinc-100"
            >
              {COMPANY.email}
            </a>
          </address>
        </div>
        <nav aria-label="Legal">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Legal
          </h2>
          <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            {LEGAL_PAGES.map(({ to, label }) => (
              <li key={to}>
                <Link
                  to={to}
                  className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <p className="border-t border-zinc-200 px-4 py-4 text-center text-xs text-zinc-500 dark:text-zinc-400 dark:border-zinc-800">
        © {new Date().getFullYear()} {COMPANY.name}. Faultline is not affiliated with GitHub.
      </p>
    </footer>
  );
}
