import { riskLevel } from '../lib/format.js';
import { useTheme } from '../lib/theme.js';

const COLORS = {
  light: { low: '#059669', medium: '#d97706', high: '#dc2626', none: '#a1a1aa', track: '#e4e4e7' },
  dark: { low: '#34d399', medium: '#fbbf24', high: '#f87171', none: '#52525b', track: '#27272a' },
};

/** Half-circle 0–100 gauge. Shows a placeholder while the analysis has no score yet. */
export default function RiskGauge({ score }) {
  const [, theme] = useTheme();
  const colors = COLORS[theme];
  const level = riskLevel(score);
  const value = level === 'none' ? 0 : Math.max(0, Math.min(100, score));
  const length = Math.PI * 40; // half circumference, r = 40
  return (
    <div
      className="flex flex-col items-center"
      role="img"
      aria-label={level === 'none' ? 'Risk score not available yet' : `Risk score ${value} of 100`}
    >
      <svg viewBox="0 0 100 56" className="h-16 w-28">
        <path
          d="M10 50 A40 40 0 0 1 90 50"
          fill="none"
          stroke={colors.track}
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M10 50 A40 40 0 0 1 90 50"
          fill="none"
          stroke={colors[level]}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(value / 100) * length} ${length}`}
          className="animate-gauge"
          style={{ '--gauge-length': length }}
        />
      </svg>
      <span className="-mt-5 text-xl font-semibold tabular-nums">
        {level === 'none' ? '—' : value}
      </span>
      <span className="text-xs text-zinc-500 dark:text-zinc-400">
        {level === 'none' ? 'risk pending' : `${level} risk`}
      </span>
    </div>
  );
}
