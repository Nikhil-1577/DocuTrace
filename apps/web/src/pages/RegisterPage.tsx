import { RegisterForm } from '../features/auth/RegisterForm';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { AuthLayout } from '../layouts/AuthLayout';

export function RegisterPage() {
  useDocumentTitle('Create account');

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Set up your DocuTrace workspace with a work email and strong password."
    >
      <RegisterForm />
    </AuthLayout>
  );
}

