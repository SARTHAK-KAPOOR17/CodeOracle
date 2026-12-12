import { useEffect, useState } from 'react';

const PERIOD = 30;
const secondsLeft = () => PERIOD - (Math.floor(Date.now() / 1000) % PERIOD);

/**
 * Live countdown of the current 30-second code window, in step with the authenticator app,
 * so the user knows whether to type the code now or wait for the next one.
 */
export default function CodeTimer() {
  const [left, setLeft] = useState(secondsLeft);
  useEffect(() => {
    const id = setInterval(() => setLeft(secondsLeft()), 250);
    return () => clearInterval(id);
  }, []);
  const r = 9;
  const c = 2 * Math.PI * r;
  const low = left <= 5;
  return (
    <div
      className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400"
      aria-live="off"
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5 -rotate-90" aria-hidden="true">
        <circle
          cx="12"
          cy="12"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.2"
          strokeWidth="3"
        />
        <circle
          cx="12"
          cy="12"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - left / PERIOD)}
          className={
            low ? 'text-amber-700 dark:text-amber-400' : 'text-orange-700 dark:text-orange-400'
          }
          style={{ transition: 'stroke-dashoffset 250ms linear' }}
        />
      </svg>
      <span>
        New code in{' '}
        <span
          className={`tabular-nums ${low ? 'text-amber-700 dark:text-amber-300' : 'text-zinc-800 dark:text-zinc-200'}`}
        >
          {left}s
        </span>
      </span>
    </div>
  );
}
