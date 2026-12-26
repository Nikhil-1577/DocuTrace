import clsx from 'clsx';
import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  eyebrow?: string;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={clsx(
        'flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-6 border-b border-[var(--dt-border)]',
        className,
      )}
    >
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-[12px] font-medium uppercase tracking-[0.06em] text-[var(--dt-accent-text)] mb-1.5">
            {eyebrow}
          </p>
        )}
        <h1 className="text-[24px] sm:text-[28px] font-semibold text-[var(--dt-text-primary)] tracking-[-0.025em]">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 text-[14.5px] text-[var(--dt-text-secondary)] max-w-[620px] leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
      )}
    </header>
  );
}

