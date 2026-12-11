import { describe, expect, it } from 'vitest';
import { formatDuration, formatUsd, riskLevel, shortSha, timeAgo } from './format.js';

describe('format', () => {
  it('formats durations', () => {
    expect(formatDuration(450)).toBe('450 ms');
    expect(formatDuration(2100)).toBe('2.1 s');
    expect(formatDuration(125_000)).toBe('2m 5s');
    expect(formatDuration(null)).toBe('—');
  });

  it('formats relative time', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    expect(timeAgo('2026-12-11T11:59:50Z', now)).toBe('just now');
    expect(timeAgo('2026-12-11T09:00:00Z', now)).toBe('3 hours ago');
    expect(timeAgo('2026-12-10T12:00:00Z', now)).toBe('yesterday');
    expect(timeAgo(null, now)).toBe('—');
  });

  it('maps risk scores to levels', () => {
    expect(riskLevel(null)).toBe('none');
    expect(riskLevel(10)).toBe('low');
    expect(riskLevel(40)).toBe('medium');
    expect(riskLevel(70)).toBe('high');
  });

  it('formats cost and shas', () => {
    expect(formatUsd(0.004)).toBe('< $0.01');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(1.234)).toBe('$1.23');
    expect(shortSha('abcdef1234')).toBe('abcdef1');
  });
});
