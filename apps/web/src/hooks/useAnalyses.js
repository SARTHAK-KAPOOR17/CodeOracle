import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api.js';
import { POLL_MS } from './useRepos.js';

const ACTIVE = new Set(['queued', 'running']);

/** Analysis + issues + fixes; polls while the analysis is still in flight. */
export function useAnalysis(id) {
  return useQuery({
    queryKey: ['analyses', id],
    queryFn: () => apiFetch(`/api/analyses/${encodeURIComponent(id)}`),
    enabled: Boolean(id),
    refetchInterval: (query) => (ACTIVE.has(query.state.data?.analysis?.status) ? POLL_MS : false),
  });
}

export function useRerunAnalysis(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch(`/api/analyses/${encodeURIComponent(id)}/rerun`, { method: 'POST', body: {} }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['analyses', id] });
      queryClient.invalidateQueries({ queryKey: ['repos'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useOverviewStats() {
  return useQuery({
    queryKey: ['stats', 'overview'],
    queryFn: () => apiFetch('/api/stats/overview'),
    refetchInterval: (query) =>
      query.state.data?.recent?.some((a) => ACTIVE.has(a.status)) ? POLL_MS : false,
  });
}
