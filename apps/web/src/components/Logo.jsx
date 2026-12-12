const NAME = 'Faultline';

/**
 * Wordmark: a stylized fault line + name.
 * `intro` plays the entrance used by the logo intro (square pops, the fault line draws itself,
 * the letters rise in). `anchor` marks the logo the intro flies to.
 */
export default function Logo({ className = '', intro = false, anchor = true }) {
  return (
    <span
      data-logo-anchor={anchor ? '' : undefined}
      className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}
    >
      <svg viewBox="0 0 24 24" className="h-6 w-6 overflow-visible" aria-hidden="true">
        <rect
          width="24"
          height="24"
          rx="6"
          className={`fill-orange-500 ${intro ? 'logo-intro-square' : ''}`}
        />
        <path
          d="M5 7h5l-2 5h5l-3 6"
          fill="none"
          pathLength="1"
          className={`stroke-zinc-950 ${intro ? 'logo-intro-line' : ''}`}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {intro ? (
        <span className="inline-flex">
          {NAME.split('').map((ch, i) => (
            <span
              key={i}
              className="logo-intro-letter"
              style={{ animationDelay: `${700 + i * 45}ms` }}
            >
              {ch}
            </span>
          ))}
        </span>
      ) : (
        NAME
      )}
    </span>
  );
}
