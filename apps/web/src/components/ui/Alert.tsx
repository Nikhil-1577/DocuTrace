import clsx from 'clsx';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import type { ReactNode } from 'react';

export type AlertVariant = 'error' | 'success' | 'info';

interface AlertProps {
  variant?: AlertVariant;
  title?: string;
  children: ReactNode;
  className?: string;
}

const variantStyles: Record<AlertVariant, { container: string; icon: typeof AlertCircle; iconColor: string }> = {
  error: {
    container:
      'bg-[var(--dt-error-bg)] border-[var(--dt-error-border)] text-[var(--dt-error)]',
    icon: AlertCircle,
    iconColor: 'text-[var(--dt-error)]',
  },
  success: {
    container:
      'bg-[var(--dt-success-bg)] border-[var(--dt-success-border)] text-[var(--dt-success)]',
    icon: CheckCircle2,
    iconColor: 'text-[var(--dt-success)]',
  },
  info: {
    container:
      'bg-[var(--dt-accent-soft)] border-[var(--dt-accent-border)] text-[var(--dt-accent-text)]',
    icon: Info,
    iconColor: 'text-[var(--dt-accent)]',
  },
};

export function Alert({ variant = 'info', title, children, className }: AlertProps) {
  const styles = variantStyles[variant];
  const Icon = styles.icon;

  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      aria-live={variant === 'error' ? 'assertive' : 'polite'}
      className={clsx(
        'flex items-start gap-2.5 px-3.5 py-3 border rounded-[var(--dt-radius-md)] text-[13.5px] leading-snug',
        styles.container,
        className,
      )}
    >
      <Icon
        className={clsx('h-4 w-4 shrink-0 mt-[2px]', styles.iconColor)}
        strokeWidth={1.9}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium mb-0.5">{title}</p>}
        <div>{children}</div>
      </div>
    </div>
  );
}

