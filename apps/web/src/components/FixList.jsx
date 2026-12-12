import { AiBadge } from './ui/Badges.jsx';
import { CheckCircle2, ExternalLink, GitPullRequest, Wrench, XCircle } from 'lucide-react';
import Card, { CardHeader } from './ui/Card.jsx';
import { formatDuration } from '../lib/format.js';

const STATUS = {
  verified: {
    label: 'Verified: tests pass',
    icon: CheckCircle2,
    text: 'text-emerald-700 dark:text-emerald-300',
  },
  merged: {
    label: 'Fix PR merged',
    icon: CheckCircle2,
    text: 'text-emerald-700 dark:text-emerald-300',
  },
  closed: { label: 'Fix PR closed', icon: XCircle, text: 'text-zinc-600 dark:text-zinc-400' },
  failed: { label: 'Not verified', icon: XCircle, text: 'text-red-700 dark:text-red-300' },
  skipped: { label: 'Skipped', icon: XCircle, text: 'text-zinc-600 dark:text-zinc-400' },
  pending: { label: 'In progress', icon: Wrench, text: 'text-amber-700 dark:text-amber-300' },
};

/** A unified diff, each line coloured; rendered as text (never as HTML). */
function Patch({ patch }) {
  return (
    <pre className="mt-3 overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs leading-5 dark:border-zinc-800 dark:bg-zinc-950">
      {patch.split('\n').map((line, i) => (
        <div
          key={i}
          className={
            line.startsWith('+') && !line.startsWith('+++')
              ? 'text-emerald-700 dark:text-emerald-300'
              : line.startsWith('-') && !line.startsWith('---')
                ? 'text-red-700 dark:text-red-300'
                : 'text-zinc-500 dark:text-zinc-400'
          }
        >
          {line || ' '}
        </div>
      ))}
    </pre>
  );
}

/** Auto-fix attempts for an analysis (Day 8): patch, sandbox test result, fix PR. */
export default function FixList({ fixes }) {
  if (!fixes?.length) return null;
  return (
    <Card className="mt-6">
      <CardHeader title={`Auto-fixes (${fixes.length})`} />
      <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
        {fixes.map((fix) => {
          const s = STATUS[fix.status] ?? STATUS.pending;
          return (
            <li key={fix.id} className="px-4 py-4 sm:px-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={`inline-flex items-center gap-1.5 text-sm font-medium ${s.text}`}>
                  <s.icon className="h-4 w-4" aria-hidden="true" /> {s.label}
                </span>
                <span className="min-w-0 truncate text-sm text-zinc-800 dark:text-zinc-200">
                  {fix.title}
                </span>
                <AiBadge label="AI-generated fix" />
                {fix.durationMs ? (
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {formatDuration(fix.durationMs)}
                  </span>
                ) : null}
                {fix.prUrl ? (
                  <a
                    href={fix.prUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto inline-flex items-center gap-1 text-sm text-orange-700 dark:text-orange-300 hover:text-orange-800 dark:hover:text-orange-200"
                  >
                    <GitPullRequest className="h-4 w-4" aria-hidden="true" /> Fix PR #{fix.prNumber}
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                ) : fix.branch ? (
                  <span className="ml-auto font-mono text-xs text-zinc-500 dark:text-zinc-400">
                    {fix.branch}
                  </span>
                ) : null}
              </div>
              {fix.explanation && (
                <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{fix.explanation}</p>
              )}
              {fix.reason && (
                <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{fix.reason}</p>
              )}
              {fix.patch && <Patch patch={fix.patch} />}
              {fix.testLogTail && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300">
                    Sandbox test output
                  </summary>
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-zinc-50 p-3 text-xs text-zinc-700 ring-1 ring-zinc-200 ring-inset dark:bg-zinc-950 dark:text-zinc-400 dark:ring-0">
                    {fix.testLogTail}
                  </pre>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
