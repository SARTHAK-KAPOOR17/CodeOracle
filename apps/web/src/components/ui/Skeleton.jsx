export function Skeleton({ className = '' }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-zinc-100 dark:bg-zinc-800/70 ${className}`}
    />
  );
}

/** Placeholder rows while a table or list loads. */
export function SkeletonRows({ rows = 4, label = 'Loading…' }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}
