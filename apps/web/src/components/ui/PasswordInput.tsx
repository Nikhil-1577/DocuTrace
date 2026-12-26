import clsx from 'clsx';
import { Eye, EyeOff } from 'lucide-react';
import { forwardRef, useState } from 'react';
import { Input, type InputProps } from './Input';

export interface PasswordInputProps extends Omit<InputProps, 'type'> {
  hasError?: boolean;
}

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput({ className, hasError, ...rest }, ref) {
    const [visible, setVisible] = useState(false);

    return (
      <div className="relative w-full">
        <Input
          ref={ref}
          type={visible ? 'text' : 'password'}
          hasError={hasError}
          className={clsx('pr-12', className)}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className={clsx(
            'absolute inset-y-0 right-0 flex items-center justify-center w-11 min-h-[44px]',
            'text-[var(--dt-text-muted)] hover:text-[var(--dt-text-primary)]',
            'rounded-r-[var(--dt-radius-sm)] transition-colors duration-[var(--dt-transition-fast)] cursor-pointer',
            'focus-visible:outline-none focus-visible:shadow-[var(--dt-focus-ring)]',
          )}
        >
          {visible ? (
            <EyeOff className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Eye className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>
      </div>
    );
  },
);

