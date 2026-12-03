import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../../../context/auth/AuthContext';
import type { Role } from '../../../types/auth/auth';

export default function ProtectedRoute({ roles }: { roles?: Role[] }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-app text-sm text-muted">
        Checking your session…
      </div>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <Outlet />;
}
