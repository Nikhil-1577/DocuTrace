import clsx from 'clsx';
import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  loadingText?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--dt-accent)] text-[var(--dt-text-inverse)] border border-transparent hover:bg-[var(--dt-accent-hover)] active:bg-[var(--dt-accent-active)] shadow-[var(--dt-shadow-xs)]',
  secondary:
    'bg-[var(--dt-surface)] text-[var(--dt-text-primary)] border border-[var(--dt-border)] hover:bg-[var(--dt-surface-subtle)] hover:border-[var(--dt-border-strong)] active:bg-[var(--dt-surface-hover)] shadow-[var(--dt-shadow-xs)]',
  ghost:
    'bg-transparent text-[var(--dt-text-secondary)] border border-transparent hover:bg-[var(--dt-surface-subtle)] hover:text-[var(--dt-text-primary)] active:bg-[var(--dt-surface-hover)]',
  danger:
    'bg-[var(--dt-error-bg)] text-[var(--dt-error)] border border-[var(--dt-error-border)] hover:bg-[#fce7e5] active:bg-[#fad8d5]',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'min-h-[38px] px-3 text-[13px] gap-1.5 rounded-[var(--dt-radius-sm)]',
  md: 'min-h-[44px] px-4 text-[14px] gap-2 rounded-[var(--dt-radius-sm)]',
  lg: 'min-h-[48px] px-5 text-[15px] gap-2 rounded-[var(--dt-radius-sm)]',
};

export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  loadingText,
  leftIcon,
  rightIcon,
  fullWidth = false,
  className,
  disabled,
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || isLoading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={isLoading || undefined}
      className={clsx(
        'inline-flex items-center justify-center font-medium leading-none transition-colors duration-[var(--dt-transition-fast)] cursor-pointer select-none whitespace-nowrap',
        'focus-visible:outline-none focus-visible:shadow-[var(--dt-focus-ring)]',
        'disabled:opacity-60 disabled:cursor-not-allowed',
        variantClasses[variant],
        sizeClasses[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {isLoading ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
          <span>{loadingText ?? children}</span>
        </>
      ) : (
        <>
          {leftIcon && <span className="shrink-0 inline-flex">{leftIcon}</span>}
          <span>{children}</span>
          {rightIcon && <span className="shrink-0 inline-flex">{rightIcon}</span>}
        </>
      )}
    </button>
  );
}

