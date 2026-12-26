import clsx from 'clsx';
import { Loader2 } from 'lucide-react';
import { BrandMark } from './BrandMark';

interface LoadingStateProps {
  label?: string;
  fullScreen?: boolean;
  className?: string;
}

export function LoadingState({
  label = 'Loading your workspace…',
  fullScreen = false,
  className,
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={clsx(
        'flex flex-col items-center justify-center gap-4 text-center px-6',
        fullScreen ? 'min-h-[100svh] bg-[var(--dt-bg)]' : 'py-16',
        className,
      )}
    >
      {fullScreen && <BrandMark size="md" className="mb-1" />}
      <Loader2
        className="h-5 w-5 animate-spin text-[var(--dt-accent)]"
        strokeWidth={1.85}
        aria-hidden="true"
      />
      <p className="text-[14px] text-[var(--dt-text-secondary)]">{label}</p>
    </div>
  );
}

