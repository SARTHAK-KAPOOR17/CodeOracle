import { useMutation, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api.js';

export const POLL_MS = 5000;
const ACTIVE = new Set(['queued', 'running']);

export function useRepos() {
  return useQuery({
    queryKey: ['repos'],
    queryFn: () => apiFetch('/api/repos'),
    // Keep polling while any repo's latest analysis is still in flight.
    refetchInterval: (query) =>
      query.state.data?.items?.some((r) => ACTIVE.has(r.lastAnalysis?.status)) ? POLL_MS : false,
  });
}

export function useRepoAnalyses(repoId, page = 1) {
  return useQuery({
    queryKey: ['repos', repoId, 'analyses', page],
    queryFn: () => apiFetch(`/api/repos/${encodeURIComponent(repoId)}/analyses?page=${page}`),
    refetchInterval: POLL_MS,
    enabled: Boolean(repoId),
  });
}

/** Only ever navigate to GitHub, whatever the API returns. */
export function isGitHubUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'github.com';
  } catch {
    return false;
  }
}

export function useConnectRepository() {
  return useMutation({
    mutationFn: async () => {
      const { url } = await apiFetch('/api/install/url');
      if (!isGitHubUrl(url)) throw new Error('Unexpected install URL');
      window.location.assign(url);
    },
  });
}
