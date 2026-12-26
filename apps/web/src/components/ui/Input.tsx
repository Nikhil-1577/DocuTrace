import clsx from 'clsx';
import { forwardRef, type InputHTMLAttributes } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, hasError = false, type = 'text', ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      type={type}
      aria-invalid={hasError || undefined}
      className={clsx(
        'w-full min-h-[44px] px-3.5 text-[15px] text-[var(--dt-text-primary)] bg-[var(--dt-surface)]',
        'border rounded-[var(--dt-radius-sm)] placeholder:text-[var(--dt-text-muted)]',
        'transition-[border-color,box-shadow] duration-[var(--dt-transition-fast)]',
        'focus:outline-none',
        'disabled:bg-[var(--dt-surface-subtle)] disabled:text-[var(--dt-text-muted)] disabled:cursor-not-allowed',
        hasError
          ? 'border-[var(--dt-error)] focus:border-[var(--dt-error)] focus:shadow-[0_0_0_3px_rgba(180,35,24,0.14)]'
          : 'border-[var(--dt-border)] hover:border-[var(--dt-border-strong)] focus:border-[var(--dt-accent)] focus:shadow-[var(--dt-focus-ring)]',
        className,
      )}
      {...rest}
    />
  );
});

