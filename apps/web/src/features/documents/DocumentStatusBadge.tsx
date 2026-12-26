import type { DocumentStatus } from '@docutrace/shared';
import clsx from 'clsx';
import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react';

const statusConfig: Record<
  DocumentStatus,
  {
    label: string;
    className: string;
    icon: 'clock' | 'spinner' | 'check' | 'error';
  }
> = {
  QUEUED: {
    label: 'Queued',
    className:
      'bg-[var(--dt-warning-bg)] text-[var(--dt-warning)] border-[var(--dt-warning-border)]',
    icon: 'clock',
  },
  PROCESSING: {
    label: 'Processing',
    className:
      'bg-[var(--dt-accent-soft)] text-[var(--dt-accent-text)] border-[var(--dt-accent-border)]',
    icon: 'spinner',
  },
  INDEXING: {
    label: 'Indexing',
    className:
      'bg-[var(--dt-accent-soft)] text-[var(--dt-accent-text)] border-[var(--dt-accent-border)]',
    icon: 'spinner',
  },
  READY: {
    label: 'Ready',
    className:
      'bg-[var(--dt-success-bg)] text-[var(--dt-success)] border-[var(--dt-success-border)]',
    icon: 'check',
  },
  FAILED: {
    label: 'Failed',
    className:
      'bg-[var(--dt-error-bg)] text-[var(--dt-error)] border-[var(--dt-error-border)]',
    icon: 'error',
  },
};

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  const cfg = statusConfig[status];

  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--dt-radius-pill)] text-[12px] font-medium border whitespace-nowrap',
        cfg.className,
      )}
    >
      {cfg.icon === 'clock' && <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />}
      {cfg.icon === 'spinner' && (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.9} aria-hidden="true" />
      )}
      {cfg.icon === 'check' && (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
      )}
      {cfg.icon === 'error' && (
        <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
      )}
      <span>{cfg.label}</span>
    </span>
  );
}

