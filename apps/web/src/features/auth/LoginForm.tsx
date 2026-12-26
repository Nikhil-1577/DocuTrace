import { loginSchema } from '@docutrace/shared';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  FormField,
  Input,
  PasswordInput,
  useToast,
} from '../../components/ui';
import { ApiError } from '../../services/apiClient';
import { useAuth } from './AuthContext';

interface LocationState {
  from?: { pathname?: string };
  registeredEmail?: string;
}

export function LoginForm() {
  const { login } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as LocationState | null) ?? null;

  const [email, setEmail] = useState(state?.registeredEmail ?? '');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFormError(null);

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const nextErrors: { email?: string; password?: string } = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === 'email' && !nextErrors.email) nextErrors.email = issue.message;
        if (field === 'password' && !nextErrors.password) nextErrors.password = issue.message;
      }
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      const user = await login(parsed.data);
      notify({
        variant: 'success',
        title: 'Signed in',
        description: `Welcome back, ${user.email}.`,
      });
      const redirectTo = state?.from?.pathname;
      const safeDestination =
        redirectTo && redirectTo.startsWith('/') && !redirectTo.startsWith('/login')
          ? redirectTo
          : '/dashboard';
      navigate(safeDestination, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.details?.length) {
          const nextErrors: { email?: string; password?: string } = {};
          for (const detail of err.details) {
            if (detail.field === 'email') nextErrors.email = detail.message;
            if (detail.field === 'password') nextErrors.password = detail.message;
          }
          setFieldErrors(nextErrors);
        }
        setFormError(err.message);
      } else {
        setFormError('Unable to sign in right now. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
      {state?.registeredEmail && !formError && (
        <Alert variant="success" title="Account created">
          Your workspace account is ready. Sign in below with your password.
        </Alert>
      )}

      {formError && <Alert variant="error">{formError}</Alert>}

      <FormField id="login-email" label="Work email" error={fieldErrors.email} required>
        <Input
          id="login-email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (fieldErrors.email) {
              setFieldErrors((prev) => ({ ...prev, email: undefined }));
            }
          }}
          hasError={Boolean(fieldErrors.email)}
          aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
          disabled={isSubmitting}
          required
        />
      </FormField>

      <FormField id="login-password" label="Password" error={fieldErrors.password} required>
        <PasswordInput
          id="login-password"
          name="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (fieldErrors.password) {
              setFieldErrors((prev) => ({ ...prev, password: undefined }));
            }
          }}
          hasError={Boolean(fieldErrors.password)}
          aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
          disabled={isSubmitting}
          required
        />
      </FormField>

      <Button
        type="submit"
        variant="primary"
        size="lg"
        fullWidth
        isLoading={isSubmitting}
        loadingText="Signing in…"
        className="mt-1"
      >
        Sign in
      </Button>

      <p className="text-center text-[14px] text-[var(--dt-text-secondary)] pt-1">
        New to DocuTrace?{' '}
        <Link
          to="/register"
          className="font-medium text-[var(--dt-accent-text)] hover:text-[var(--dt-accent-hover)] underline underline-offset-4 decoration-[var(--dt-accent-border)] hover:decoration-[var(--dt-accent)] transition-colors"
        >
          Create an account
        </Link>
      </p>
    </form>
  );
}

