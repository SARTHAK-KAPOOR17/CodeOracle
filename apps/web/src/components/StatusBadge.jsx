const STYLES = {
  queued: 'border-zinc-600 bg-zinc-800 text-zinc-300',
  running: 'border-sky-700 bg-sky-950 text-sky-300',
  completed: 'border-emerald-700 bg-emerald-950 text-emerald-300',
  failed: 'border-red-700 bg-red-950 text-red-300',
};

export default function StatusBadge({ status }) {
  const style = STYLES[status] ?? STYLES.queued;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${style}`}
    >
      {status === 'running' && (
        <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
      )}
      {status}
    </span>
  );
}
