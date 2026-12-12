import { Navigate } from 'react-router-dom';
import { authRedirect, useMe } from '../hooks/useAuth.js';
import Spinner from './Spinner.jsx';

/** Dashboard pages: signed in *and* past the authenticator code (2FA is required). */
// `allowWithoutTerms`: Settings stays reachable so a user can download or delete their data
// without accepting new terms.
export default function ProtectedRoute({ children, allowWithoutTerms = false }) {
  const { data: user, isLoading, isError } = useMe();
  if (isLoading) return <Spinner label="Loading…" />;
  if (isError) return <Navigate to="/login" replace />;
  const redirect = authRedirect(user);
  if (redirect === '/accept-terms' && allowWithoutTerms) return children;
  if (redirect) return <Navigate to={redirect} replace />;
  return children;
}
