import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import Spinner from '../components/Spinner.jsx';
import { ME_KEY, authRedirect, useMe } from '../hooks/useAuth.js';

/** Landing spot after GitHub sign-in; refreshes /me, then on to 2FA setup or the code. */
export default function LoginCallback() {
  const queryClient = useQueryClient();
  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: ME_KEY });
  }, [queryClient]);

  const { data: user, isFetching, isError } = useMe();
  if (isFetching) return <Spinner label="Signing you in…" />;
  if (isError || !user) return <Navigate to="/login?login=failed" replace />;
  return <Navigate to={authRedirect(user) ?? '/dashboard'} replace />;
}
