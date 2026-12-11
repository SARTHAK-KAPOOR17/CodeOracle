import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import Spinner from '../components/Spinner.jsx';
import { ME_KEY, useMe } from '../hooks/useAuth.js';

/** Landing spot after the API sets the session cookie; refreshes /me then routes on. */
export default function LoginCallback() {
  const queryClient = useQueryClient();
  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: ME_KEY });
  }, [queryClient]);

  const { data: user, isFetching, isError } = useMe();
  if (isFetching) return <Spinner label="Signing you in…" />;
  if (isError || !user) return <Navigate to="/?login=failed" replace />;
  return <Navigate to="/dashboard" replace />;
}
