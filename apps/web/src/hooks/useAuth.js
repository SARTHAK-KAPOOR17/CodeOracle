import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiFetch } from '../lib/api.js';

export const ME_KEY = ['me'];

/**
 * Where a user belongs: not signed in -> /login, first factor done but no 2FA yet -> setup,
 * 2FA on but not entered this session -> code page, otherwise null (allowed in).
 */
export function authRedirect(user) {
  if (!user) return '/login';
  if (!user.twoFactor?.enabled) return '/setup-2fa';
  if (!user.twoFactor?.verified) return '/login/2fa';
  if (user.terms && !user.terms.accepted) return '/accept-terms';
  return null;
}

/** POST to an auth route, then refresh /me so guards see the new session. */
export function useAuthAction(path) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body = {}) => apiFetch(path, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ME_KEY }),
  });
}

/** Current user (possibly half signed in, see twoFactor), or null when not logged in. */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await apiFetch('/api/me');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch('/api/auth/logout', { method: 'POST' }),
    onSuccess: () => {
      queryClient.setQueryData(ME_KEY, null);
      queryClient.clear();
    },
  });
}
