import { describe, expect, it, vi } from 'vitest';
import { registry } from '../src/metrics.js';
import { runRetention } from '../src/retention.js';

const log = { info: vi.fn(), error: vi.fn() };

describe('retention job', () => {
  it('passes the configured limits and counts deletions', async () => {
    const purge = vi.fn(async () => ({ repos: 2, analyses: 7 }));
    const result = await runRetention({ analysisDays: 90, inactiveRepoDays: 14, log, purge });
    expect(purge).toHaveBeenCalledWith({ analysisDays: 90, inactiveRepoDays: 14 });
    expect(result).toEqual({ repos: 2, analyses: 7 });
    const text = await registry.metrics();
    expect(text).toContain('faultline_retention_deleted_total{kind="analysis"} 7');
    expect(text).toContain('faultline_retention_runs_total{status="success"} 1');
  });

  it('records a failure without throwing', async () => {
    const purge = vi.fn(async () => {
      throw new Error('mongo down');
    });
    expect(await runRetention({ analysisDays: 1, inactiveRepoDays: 1, log, purge })).toBeNull();
    expect(log.error).toHaveBeenCalled();
    expect(await registry.metrics()).toContain(
      'faultline_retention_runs_total{status="failure"} 1',
    );
  });
});
