import { Link } from 'react-router-dom';
import { RiskChip, StatusBadge } from './ui/Badges.jsx';
import { timeAgo } from '../lib/format.js';
import { stagger } from '../lib/motion.js';

/**
 * PR analyses table; `showRepo` adds a repository column (Overview). `analysisHref` lets the
 * public demo link to its own pages.
 */
export default function AnalysesTable({
  items,
  showRepo = false,
  analysisHref = (a) => `/analyses/${a.id}`,
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-2.5 font-medium">PR</th>
            <th className="px-4 py-2.5 font-medium">Title</th>
            {showRepo && <th className="px-4 py-2.5 font-medium">Repository</th>}
            <th className="px-4 py-2.5 font-medium">Risk</th>
            <th className="px-4 py-2.5 font-medium">Issues</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
            <th className="px-4 py-2.5 font-medium">When</th>
          </tr>
        </thead>
        <tbody>
          {items.map((a, i) => (
            <tr
              key={a.id}
              style={stagger(i, 40)}
              className="animate-fade-in border-t border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900/60"
            >
              <td className="px-4 py-3 font-mono text-zinc-600 dark:text-zinc-400">
                #{a.prNumber}
              </td>
              <td className="max-w-xs px-4 py-3">
                <Link
                  to={analysisHref(a)}
                  className="block truncate font-medium text-zinc-900 dark:text-zinc-100 hover:text-orange-700 dark:hover:text-orange-300"
                >
                  {a.prTitle ?? 'Untitled pull request'}
                </Link>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                  {a.prAuthor ?? 'unknown'}
                </span>
              </td>
              {showRepo && (
                <td className="whitespace-nowrap px-4 py-3 text-zinc-600 dark:text-zinc-400">
                  <Link
                    to={`/repos/${a.repoId}`}
                    className="hover:text-zinc-800 dark:hover:text-zinc-200"
                  >
                    {a.repoFullName ?? '—'}
                  </Link>
                </td>
              )}
              <td className="px-4 py-3">
                <RiskChip score={a.riskScore} />
              </td>
              <td className="px-4 py-3 tabular-nums text-zinc-700 dark:text-zinc-300">
                {a.issuesCount ?? '—'}
              </td>
              <td className="px-4 py-3">
                <StatusBadge status={a.status} />
              </td>
              <td
                className="whitespace-nowrap px-4 py-3 text-zinc-500 dark:text-zinc-400"
                title={a.createdAt}
              >
                {timeAgo(a.createdAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
