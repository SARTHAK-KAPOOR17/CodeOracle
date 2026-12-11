/** Wordmark: a stylized fault line + name. */
export default function Logo({ className = '' }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
        <rect width="24" height="24" rx="6" className="fill-orange-500" />
        <path
          d="M5 7h5l-2 5h5l-3 6"
          fill="none"
          className="stroke-zinc-950"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Faultline
    </span>
  );
}
