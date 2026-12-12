import { Navigate } from 'react-router-dom';
import { authRedirect, useMe } from '../hooks/useAuth.js';
import Spinner from './Spinner.jsx';

/** Dashboard pages: signed in *and* past the authenticator code (2FA is required). */
export default function ProtectedRoute({ children }) {
  const { data: user, isLoading, isError } = useMe();
  if (isLoading) return <Spinner label="Loading…" />;
  if (isError) return <Navigate to="/login" replace />;
  const redirect = authRedirect(user);
  if (redirect) return <Navigate to={redirect} replace />;
  return children;
}
