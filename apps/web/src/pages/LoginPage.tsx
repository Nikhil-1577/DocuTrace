import { LoginForm } from '../features/auth/LoginForm';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { AuthLayout } from '../layouts/AuthLayout';

export function LoginPage() {
  useDocumentTitle('Sign in');

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to your DocuTrace workspace to continue."
    >
      <LoginForm />
    </AuthLayout>
  );
}

