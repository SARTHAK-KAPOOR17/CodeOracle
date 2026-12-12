import { describe, expect, it } from 'vitest';
import { memoryRateStore } from '@faultline/shared/rateLimit';
import { createAutofixBudget } from '../src/autofixBudget.js';

describe('auto-fix budget', () => {
  it('caps fixes per repository and per installation per day', async () => {
    const budget = createAutofixBudget({
      store: memoryRateStore(),
      perRepoPerDay: 2,
      perInstallationPerDay: 3,
    });
    const take = (repoId) => budget.take({ repoId, installationId: 1 });
    expect((await take('a')).allowed).toBe(true);
    expect((await take('a')).allowed).toBe(true);
    expect(await take('a')).toEqual({
      allowed: false,
      reason: 'daily auto-fix limit reached for this repository (2)',
    });
    expect((await take('b')).allowed).toBe(true); // installation: 3rd
    expect((await take('c')).reason).toBe('daily auto-fix limit reached for this installation (3)');
  });

  it('fails closed when Redis is unavailable', async () => {
    const budget = createAutofixBudget({
      store: {
        hit: async () => {
          throw new Error('redis down');
        },
      },
      perRepoPerDay: 10,
      perInstallationPerDay: 30,
    });
    expect(await budget.take({ repoId: 'a', installationId: 1 })).toEqual({
      allowed: false,
      reason: 'auto-fix budget unavailable',
    });
  });

  it('a budget of 0 turns auto-fix off', async () => {
    const budget = createAutofixBudget({
      store: memoryRateStore(),
      perRepoPerDay: 0,
      perInstallationPerDay: 30,
    });
    expect((await budget.take({ repoId: 'a', installationId: 1 })).allowed).toBe(false);
  });
});
