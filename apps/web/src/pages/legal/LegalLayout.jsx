import { TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import PublicHeader from '../../components/layout/PublicHeader.jsx';
import SiteFooter from '../../components/layout/SiteFooter.jsx';
import { EFFECTIVE_DATE, HAS_PLACEHOLDERS, LEGAL_PAGES } from '../../legal/company.js';

export function H2({ id, children }) {
  return (
    <h2
      id={id}
      className="mt-10 scroll-mt-24 text-lg font-semibold text-zinc-900 dark:text-zinc-100"
    >
      {children}
    </h2>
  );
}
export function H3({ children }) {
  return <h3 className="mt-6 font-semibold text-zinc-900 dark:text-zinc-100">{children}</h3>;
}
export function P({ children }) {
  return <p className="mt-3 leading-7 text-zinc-700 dark:text-zinc-300">{children}</p>;
}
export function UL({ children }) {
  return (
    <ul className="mt-3 list-disc space-y-1.5 pl-6 leading-7 text-zinc-700 marker:text-zinc-400 dark:text-zinc-300">
      {children}
    </ul>
  );
}
export function Table({ head, rows }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
      <table className="w-full text-left text-sm">
        <thead className="bg-zinc-50 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="px-4 py-2.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {rows.map((row) => (
            <tr key={row[0]} className="align-top">
              {row.map((cell, i) => (
                <td key={i} className="px-4 py-2.5 text-zinc-700 dark:text-zinc-300">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function A({ href, children }) {
  return (
    <a
      href={href}
      className="font-medium text-orange-700 underline underline-offset-2 hover:text-orange-800 dark:text-orange-300 dark:hover:text-orange-200"
    >
      {children}
    </a>
  );
}

/** Shared frame for the legal pages: header, side navigation, effective date, footer. */
export default function LegalLayout({ title, summary, children }) {
  useEffect(() => {
    document.title = `${title} · Faultline`;
    return () => {
      document.title = 'Faultline';
    };
  }, [title]);

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <PublicHeader />
      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[13rem_1fr]">
        <nav aria-label="Legal pages" className="lg:sticky lg:top-24 lg:self-start">
          <ul className="flex flex-wrap gap-2 lg:flex-col lg:gap-0.5">
            {LEGAL_PAGES.map(({ to, label }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  className={({ isActive }) =>
                    `block rounded-lg px-3 py-1.5 text-sm ${
                      isActive
                        ? 'bg-orange-50 font-medium text-orange-800 dark:bg-orange-500/10 dark:text-orange-200'
                        : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100'
                    }`
                  }
                >
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" className="min-w-0 max-w-3xl animate-fade-up">
          {HAS_PLACEHOLDERS && (
            <p
              role="note"
              className="mb-6 flex gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Draft: details in [BRACKETS] still have to be filled in by the operator of this
              Faultline instance before launch.
            </p>
          )}
          <p className="text-sm font-medium text-orange-700 dark:text-orange-300">Legal</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-zinc-900 sm:text-4xl dark:text-zinc-50">
            {title}
          </h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            Effective {EFFECTIVE_DATE}
          </p>
          {summary && (
            <div className="mt-6 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm leading-6 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300">
              <p className="font-medium text-zinc-900 dark:text-zinc-100">In short</p>
              {summary}
            </div>
          )}
          <article className="pb-10">{children}</article>
        </main>
      </div>
      <SiteFooter />
    </div>
  );
}
