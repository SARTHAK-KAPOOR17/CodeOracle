/**
 * Daily auto-fix budgets (rate limits): each attempted fix costs LLM tokens and minutes of
 * sandbox CPU, so they are capped per repository and per installation in Redis (fixed
 * 24 h windows, shared by every worker). Fails closed: if Redis cannot be asked, no fix runs.
 */
const DAY_SEC = 24 * 60 * 60;

export function createAutofixBudget({ store, perRepoPerDay, perInstallationPerDay }) {
  return {
    /** Spend one fix attempt. Returns { allowed, reason }. */
    async take({ repoId, installationId }) {
      try {
        const repo = await store.hit(`autofix:repo:${repoId}`, DAY_SEC);
        if (repo.count > perRepoPerDay) {
          return {
            allowed: false,
            reason: `daily auto-fix limit reached for this repository (${perRepoPerDay})`,
          };
        }
        const inst = await store.hit(`autofix:installation:${installationId}`, DAY_SEC);
        if (inst.count > perInstallationPerDay) {
          return {
            allowed: false,
            reason: `daily auto-fix limit reached for this installation (${perInstallationPerDay})`,
          };
        }
        return { allowed: true };
      } catch {
        return { allowed: false, reason: 'auto-fix budget unavailable' };
      }
    },
  };
}
