import { describe, expect, it } from 'vitest';
import { groupByFile } from './AnalysisDetail.jsx';

describe('groupByFile', () => {
  it('groups by file, most severe file first, issues sorted by severity then line', () => {
    const groups = groupByFile([
      { file: 'b.js', severity: 'low', lineStart: 1 },
      { file: 'a.js', severity: 'medium', lineStart: 9 },
      { file: 'b.js', severity: 'critical', lineStart: 5 },
      { file: 'a.js', severity: 'medium', lineStart: 2 },
    ]);
    expect(groups.map((g) => g.file)).toEqual(['b.js', 'a.js']);
    expect(groups[0].items.map((i) => i.severity)).toEqual(['critical', 'low']);
    expect(groups[1].items.map((i) => i.lineStart)).toEqual([2, 9]);
  });
});
