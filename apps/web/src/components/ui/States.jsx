import { AlertTriangle, RefreshCw } from 'lucide-react';

export function ErrorState({ title = 'Something went wrong', message, onRetry }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <AlertTriangle className="h-8 w-8 text-red-700 dark:text-red-400" aria-hidden="true" />
      <p className="font-medium text-zinc-800 dark:text-zinc-200">{title}</p>
      {message && <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">{message}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-2 rounded-md border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-sm text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      {Icon && (
        <span className="rounded-full bg-zinc-100 dark:bg-zinc-800/80 p-3">
          <Icon className="h-6 w-6 text-zinc-600 dark:text-zinc-400" aria-hidden="true" />
        </span>
      )}
      <p className="font-medium text-zinc-800 dark:text-zinc-200">{title}</p>
      {children && (
        <div className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">{children}</div>
      )}
      {action}
    </div>
  );
}
