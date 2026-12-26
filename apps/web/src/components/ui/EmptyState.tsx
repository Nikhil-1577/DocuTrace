import clsx from 'clsx';
import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  badge?: string;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  badge,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={clsx(
        'flex flex-col items-center text-center px-6 py-12 sm:px-10 sm:py-16',
        'bg-[var(--dt-surface)] border border-[var(--dt-border)] rounded-[var(--dt-radius-lg)]',
        className,
      )}
    >
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-[var(--dt-radius-md)] bg-[var(--dt-surface-subtle)] border border-[var(--dt-border)] text-[var(--dt-accent)]">
        {icon}
      </div>

      {badge && (
        <span className="mb-3 inline-flex items-center px-2.5 py-0.5 rounded-[var(--dt-radius-pill)] text-[11.5px] font-medium bg-[var(--dt-warning-bg)] text-[var(--dt-warning)] border border-[var(--dt-warning-border)]">
          {badge}
        </span>
      )}

      <h2 className="text-[18px] sm:text-[20px] font-semibold text-[var(--dt-text-primary)] max-w-[460px]">
        {title}
      </h2>

      <p className="mt-2.5 text-[14.5px] text-[var(--dt-text-secondary)] leading-relaxed max-w-[500px]">
        {description}
      </p>

      {(action || secondaryAction) && (
        <div className="mt-7 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 w-full sm:w-auto">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

