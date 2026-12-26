import { passwordPolicyChecks, registerSchema } from '@docutrace/shared';
import clsx from 'clsx';
import { Check } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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

export function RegisterForm() {
  const { register } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFormError(null);
    setPasswordTouched(true);

    const parsed = registerSchema.safeParse({ email, password });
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
      const created = await register(parsed.data);
      notify({
        variant: 'success',
        title: 'Account created',
        description: 'Sign in to access your DocuTrace workspace.',
      });
      navigate('/login', {
        replace: true,
        state: { registeredEmail: created.email },
      });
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
        setFormError('Unable to create your account right now. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
      {formError && <Alert variant="error">{formError}</Alert>}

      <FormField id="register-email" label="Work email" error={fieldErrors.email} required>
        <Input
          id="register-email"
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
          aria-describedby={fieldErrors.email ? 'register-email-error' : undefined}
          disabled={isSubmitting}
          required
        />
      </FormField>

      <div className="flex flex-col gap-2.5">
        <FormField
          id="register-password"
          label="Password"
          error={fieldErrors.password}
          required
        >
          <PasswordInput
            id="register-password"
            name="password"
            autoComplete="new-password"
            placeholder="Create a strong password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (!passwordTouched) setPasswordTouched(true);
              if (fieldErrors.password) {
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }
            }}
            onBlur={() => setPasswordTouched(true)}
            hasError={Boolean(fieldErrors.password)}
            aria-describedby={
              fieldErrors.password
                ? 'register-password-error register-password-rules'
                : 'register-password-rules'
            }
            disabled={isSubmitting}
            required
          />
        </FormField>

        <ul
          id="register-password-rules"
          aria-label="Password requirements"
          className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 px-3 py-2.5 rounded-[var(--dt-radius-sm)] bg-[var(--dt-surface-subtle)] border border-[var(--dt-border-subtle)]"
        >
          {passwordPolicyChecks.map((rule) => {
            const passed = rule.test(password);
            return (
              <li
                key={rule.id}
                className={clsx(
                  'flex items-center gap-2 text-[12.5px] leading-snug transition-colors duration-[var(--dt-transition-fast)]',
                  passed
                    ? 'text-[var(--dt-success)] font-medium'
                    : passwordTouched && password.length > 0
                      ? 'text-[var(--dt-text-secondary)]'
                      : 'text-[var(--dt-text-muted)]',
                )}
              >
                <span
                  aria-hidden="true"
                  className={clsx(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-[var(--dt-transition-fast)]',
                    passed
                      ? 'bg-[var(--dt-success)] border-[var(--dt-success)] text-white'
                      : 'border-[var(--dt-border-strong)] bg-[var(--dt-surface)]',
                  )}
                >
                  {passed && <Check className="h-2.5 w-2.5" strokeWidth={2.75} />}
                </span>
                <span>{rule.label}</span>
              </li>
            );
          })}
        </ul>
      </div>

      <Button
        type="submit"
        variant="primary"
        size="lg"
        fullWidth
        isLoading={isSubmitting}
        loadingText="Creating account…"
        className="mt-1"
      >
        Create account
      </Button>

      <p className="text-center text-[14px] text-[var(--dt-text-secondary)] pt-1">
        Already have an account?{' '}
        <Link
          to="/login"
          className="font-medium text-[var(--dt-accent-text)] hover:text-[var(--dt-accent-hover)] underline underline-offset-4 decoration-[var(--dt-accent-border)] hover:decoration-[var(--dt-accent)] transition-colors"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}

