import { AiBadge, SeverityBadge, SourceTag } from './ui/Badges.jsx';

export default function IssueCard({ issue }) {
  const lines =
    issue.lineEnd > issue.lineStart
      ? `L${issue.lineStart}–${issue.lineEnd}`
      : `L${issue.lineStart}`;
  return (
    <li className="space-y-2 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={issue.severity} />
        <SourceTag source={issue.source} />
        {issue.source === 'llm' && <AiBadge />}
        <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{lines}</span>
        {issue.ruleId && (
          <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{issue.ruleId}</span>
        )}
      </div>
      <p className="font-medium text-zinc-900 dark:text-zinc-100">{issue.title}</p>
      {issue.explanation && (
        <p className="whitespace-pre-line text-sm text-zinc-600 dark:text-zinc-400">
          {issue.explanation}
        </p>
      )}
      {issue.suggestion && (
        <div className="rounded-lg border border-emerald-200/60 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-sm text-emerald-900 dark:text-emerald-100">
          <span className="font-medium text-emerald-700 dark:text-emerald-300">Suggestion: </span>
          <span className="whitespace-pre-line">{issue.suggestion}</span>
        </div>
      )}
      {issue.source === 'llm' && typeof issue.confidence === 'number' && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Confidence {Math.round(issue.confidence * 100)}%
        </p>
      )}
    </li>
  );
}
