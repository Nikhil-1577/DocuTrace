import { Navigate, Outlet } from 'react-router-dom';
import { LoadingState } from '../../components/ui';
import { useAuth } from './AuthContext';

export function GuestRoute() {
  const { isAuthenticated, isInitializing } = useAuth();

  if (isInitializing) {
    return <LoadingState fullScreen label="Loading DocuTrace…" />;
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

