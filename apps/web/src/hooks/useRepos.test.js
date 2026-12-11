import { describe, expect, it } from 'vitest';
import { isGitHubUrl } from './useRepos.js';

describe('isGitHubUrl', () => {
  it('only allows https://github.com URLs', () => {
    expect(isGitHubUrl('https://github.com/apps/faultline/installations/new')).toBe(true);
    expect(isGitHubUrl('http://github.com/apps/x')).toBe(false);
    expect(isGitHubUrl('https://github.com.evil.example/x')).toBe(false);
    expect(isGitHubUrl('javascript:alert(1)')).toBe(false);
    expect(isGitHubUrl(undefined)).toBe(false);
  });
});
