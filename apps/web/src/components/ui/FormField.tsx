import clsx from 'clsx';
import { AlertCircle } from 'lucide-react';
import type { ReactNode } from 'react';

interface FormFieldProps {
  id: string;
  label: string;
  error?: string;
  helperText?: string;
  required?: boolean;
  className?: string;
  labelRight?: ReactNode;
  children: ReactNode;
}

export function FormField({
  id,
  label,
  error,
  helperText,
  required = false,
  className,
  labelRight,
  children,
}: FormFieldProps) {
  return (
    <div className={clsx('flex flex-col gap-1.5', className)}>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-[13.5px] font-medium text-[var(--dt-text-primary)] leading-snug"
        >
          {label}
          {required && (
            <span className="sr-only"> (required)</span>
          )}
        </label>
        {labelRight}
      </div>

      {children}

      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="flex items-start gap-1.5 text-[13px] leading-snug text-[var(--dt-error)] mt-0.5"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-[2px]" strokeWidth={1.9} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : helperText ? (
        <p
          id={`${id}-helper`}
          className="text-[12.5px] leading-snug text-[var(--dt-text-muted)]"
        >
          {helperText}
        </p>
      ) : null}
    </div>
  );
}

