import { AlertTriangle } from 'lucide-react';
import { Button } from './Button';

interface ErrorStateProps {
  title?: string;
  description: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorState({
  title = 'Something went wrong',
  description,
  onRetry,
  retryLabel = 'Try again',
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center text-center px-6 py-12 bg-[var(--dt-surface)] border border-[var(--dt-border)] rounded-[var(--dt-radius-lg)]"
    >
      <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-[var(--dt-radius-md)] bg-[var(--dt-error-bg)] border border-[var(--dt-error-border)] text-[var(--dt-error)]">
        <AlertTriangle className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
      </div>
      <h2 className="text-[17px] font-semibold text-[var(--dt-text-primary)]">{title}</h2>
      <p className="mt-2 text-[14px] text-[var(--dt-text-secondary)] max-w-[420px] leading-relaxed">
        {description}
      </p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry} className="mt-5">
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

