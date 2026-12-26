import clsx from 'clsx';

interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  className?: string;
}

const iconSizeMap = {
  sm: 24,
  md: 28,
  lg: 34,
} as const;

export function BrandMark({
  size = 'md',
  showWordmark = true,
  className,
}: BrandMarkProps) {
  const px = iconSizeMap[size];

  return (
    <span className={clsx('inline-flex items-center gap-2.5 select-none', className)}>
      <svg
        width={px}
        height={px}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="32" height="32" rx="7" fill="var(--dt-accent)" />
        <rect
          x="8.5"
          y="7"
          width="11"
          height="15"
          rx="2"
          stroke="var(--dt-text-inverse)"
          strokeWidth="1.6"
          opacity="0.52"
        />
        <rect
          x="12"
          y="10"
          width="11.5"
          height="15"
          rx="2"
          fill="var(--dt-accent)"
          stroke="var(--dt-text-inverse)"
          strokeWidth="1.6"
        />
        <path
          d="M15.75 14.5H19.25M15.75 18H20.25"
          stroke="var(--dt-text-inverse)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="15.85" cy="21.4" r="1.2" fill="var(--dt-accent-marker)" />
      </svg>

      {showWordmark && (
        <span
          className={clsx(
            'font-semibold tracking-[-0.025em] text-[var(--dt-text-primary)] leading-none',
            size === 'sm' && 'text-[15px]',
            size === 'md' && 'text-[16.5px]',
            size === 'lg' && 'text-[19px]',
          )}
        >
          DocuTrace
        </span>
      )}
    </span>
  );
}

