import { Navigate } from 'react-router-dom';
import { useMe } from '../hooks/useAuth.js';
import Spinner from './Spinner.jsx';

export default function ProtectedRoute({ children }) {
  const { data: user, isLoading, isError } = useMe();
  if (isLoading) return <Spinner label="Loading…" />;
  if (isError || !user) return <Navigate to="/" replace />;
  return children;
}
