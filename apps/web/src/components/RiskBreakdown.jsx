import Card, { CardHeader } from './ui/Card.jsx';

// Weights from docs/ARCHITECTURE.md section 8; the stored breakdown is in points.
export const RISK_FACTORS = [
  {
    key: 'hotspot',
    label: 'Hotspot',
    hint: 'bug-fix commits on these files in the last year',
    weight: 30,
  },
  {
    key: 'churn',
    label: 'Churn',
    hint: 'lines changed in these files in the last 90 days',
    weight: 20,
  },
  {
    key: 'testGap',
    label: 'Test gap',
    hint: 'source changed without matching test changes',
    weight: 20,
  },
  {
    key: 'staticSeverity',
    label: 'Issue severity',
    hint: 'critical, high and medium issues found',
    weight: 20,
  },
  { key: 'size', label: 'Change size', hint: 'lines changed in this pull request', weight: 10 },
];

const BAR = (ratio) =>
  ratio >= 0.7 ? 'bg-red-400' : ratio >= 0.4 ? 'bg-amber-400' : 'bg-emerald-400';

/** "`src/a.js` had 7 bug-fix commits" -> text with <code> for the backticked parts. */
export function ReasonText({ text }) {
  return String(text)
    .split(/(`[^`]+`)/)
    .map((part, i) =>
      part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
        <code
          key={i}
          className="rounded bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5 text-[0.85em] text-zinc-800 dark:text-zinc-200"
        >
          {part.slice(1, -1)}
        </code>
      ) : (
        part
      ),
    );
}

const fmt = (n) => (Number.isInteger(n) ? n : n.toFixed(1));

/** Why the risk score is what it is: top reasons + one bar per factor. */
export default function RiskBreakdown({ breakdown, reasons = [], history }) {
  if (!breakdown) return null;
  return (
    <Card className="mt-6">
      <CardHeader title="Why this risk score" />
      <div className="grid gap-6 p-4 sm:p-6 md:grid-cols-2">
        <div>
          {reasons.length ? (
            <ul
              className="space-y-2 text-sm text-zinc-700 dark:text-zinc-300"
              aria-label="Top risk reasons"
            >
              {reasons.map((r) => (
                <li key={r} className="flex gap-2">
                  <span aria-hidden className="text-zinc-500 dark:text-zinc-400">
                    •
                  </span>
                  <span>
                    <ReasonText text={r} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Nothing in this change stands out as risky.
            </p>
          )}
          {history === 'unavailable' && (
            <p className="mt-3 rounded-md bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              Git history could not be read, so hotspot and churn were not scored.
            </p>
          )}
        </div>
        <ul className="space-y-3" aria-label="Risk factors">
          {RISK_FACTORS.map((f) => {
            const points = Math.max(0, Math.min(f.weight, breakdown[f.key] ?? 0));
            const ratio = points / f.weight;
            return (
              <li key={f.key} title={f.hint}>
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-700 dark:text-zinc-300">{f.label}</span>
                  <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                    {fmt(points)} / {f.weight}
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800" aria-hidden>
                  <div
                    className={`h-1.5 origin-left animate-grow-x rounded-full ${BAR(ratio)}`}
                    style={{ width: `${ratio * 100}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}
