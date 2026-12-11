import { riskLevel } from '../lib/format.js';

const COLORS = { low: '#34d399', medium: '#fbbf24', high: '#f87171', none: '#52525b' };

/** Half-circle 0–100 gauge. Shows a placeholder until the risk score exists (Day 7). */
export default function RiskGauge({ score }) {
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
          stroke="#27272a"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M10 50 A40 40 0 0 1 90 50"
          fill="none"
          stroke={COLORS[level]}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(value / 100) * length} ${length}`}
        />
      </svg>
      <span className="-mt-5 text-xl font-semibold tabular-nums">
        {level === 'none' ? '—' : value}
      </span>
      <span className="text-xs text-zinc-500">
        {level === 'none' ? 'risk pending' : `${level} risk`}
      </span>
    </div>
  );
}
