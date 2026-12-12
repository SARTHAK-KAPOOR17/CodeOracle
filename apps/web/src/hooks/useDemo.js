import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api.js';

/** Public sample data for /demo (no session). Static, so it is fetched once. */
export function useDemo() {
  return useQuery({
    queryKey: ['demo'],
    queryFn: () => apiFetch('/api/demo'),
    staleTime: Infinity,
    retry: false,
  });
}

export function useDemoAnalysis(id) {
  return useQuery({
    queryKey: ['demo', 'analyses', id],
    queryFn: () => apiFetch(`/api/demo/analyses/${encodeURIComponent(id)}`),
    enabled: Boolean(id),
    staleTime: Infinity,
    retry: false,
  });
}
