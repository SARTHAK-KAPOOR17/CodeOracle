import { stagger, useCountUp } from '../../lib/motion.js';
import { Skeleton } from './Skeleton.jsx';

export default function StatCard({ icon: Icon, label, value, hint, loading, index = 0, children }) {
  const shown = useCountUp(loading ? null : value);
  return (
    <div
      style={stagger(index)}
      className="lift animate-fade-up rounded-xl border border-zinc-200 bg-white p-4 shadow-sm shadow-zinc-900/[0.03] dark:border-zinc-800 dark:bg-zinc-900/50 dark:shadow-none"
    >
      <div className="flex items-center justify-between gap-2 text-sm text-zinc-600 dark:text-zinc-400">
        <span>{label}</span>
        {Icon && <Icon className="h-4 w-4 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />}
      </div>
      {loading ? (
        <Skeleton className="mt-3 h-8 w-20" />
      ) : (
        <p className="mt-2 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
          {shown}
        </p>
      )}
      {hint && !loading && <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{hint}</p>}
      {children}
    </div>
  );
}
