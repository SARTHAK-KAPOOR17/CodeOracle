export default function Spinner({ label }) {
  return (
    <div
      role="status"
      className="flex min-h-screen items-center justify-center gap-3 text-zinc-600 dark:text-zinc-400"
    >
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-zinc-400 dark:border-zinc-600 border-t-orange-500" />
      <span>{label}</span>
    </div>
  );
}
