import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../../lib/theme.js';

const PALETTE = {
  light: { grid: '#e4e4e7', axis: '#52525b', cursor: '#d4d4d8', line: '#ea580c' },
  dark: { grid: '#27272a', axis: '#a1a1aa', cursor: '#3f3f46', line: '#f97316' },
};

const shortDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-zinc-800 dark:text-zinc-200">{shortDate(label)}</p>
      <p className="text-zinc-600 dark:text-zinc-400">
        Avg risk:{' '}
        <span className="text-orange-700 dark:text-orange-300">{point.avgRisk ?? '—'}</span>
      </p>
      <p className="text-zinc-600 dark:text-zinc-400">Analyses: {point.analyses}</p>
    </div>
  );
}

/** Average risk per day (0–100). */
export default function RiskTrendChart({ data }) {
  const [, theme] = useTheme();
  const c = PALETTE[theme];
  return (
    <div className="h-64 w-full">
      {/* The same numbers as text, for screen readers (the chart itself is hidden from them). */}
      <table className="sr-only">
        <caption>Average risk score per day</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Average risk</th>
            <th scope="col">Analyses</th>
          </tr>
        </thead>
        <tbody>
          {(data ?? []).map((d) => (
            <tr key={d.date}>
              <td>{shortDate(d.date)}</td>
              <td>{d.avgRisk ?? 'none'}</td>
              <td>{d.analyses}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div aria-hidden="true" className="h-full w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 16, bottom: 0, left: -16 }}>
            <CartesianGrid stroke={c.grid} vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={shortDate}
              stroke={c.axis}
              fontSize={12}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
            />
            <YAxis
              domain={[0, 100]}
              stroke={c.axis}
              fontSize={12}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip content={<ChartTooltip />} cursor={{ stroke: c.cursor }} />
            <Line
              type="monotone"
              dataKey="avgRisk"
              stroke={c.line}
              strokeWidth={2.5}
              dot={{ r: 3, fill: c.line }}
              connectNulls
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
