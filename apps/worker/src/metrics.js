import { Counter, Histogram, Registry } from 'prom-client';

/** Worker metrics. Served on /metrics together with the queue metrics (Day 9). */
export const registry = new Registry();

export const riskScore = new Histogram({
  name: 'faultline_risk_score',
  help: 'Bug Risk Score (0-100) of analyzed PRs',
  buckets: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
  registers: [registry],
});

export const fixesTotal = new Counter({
  name: 'faultline_fixes_total',
  help: 'Auto-fix attempts by result (verified, failed, skipped)',
  labelNames: ['result'],
  registers: [registry],
});
