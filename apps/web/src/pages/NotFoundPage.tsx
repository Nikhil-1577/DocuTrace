import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/ui';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page not found');

  return (
    <div className="min-h-[100svh] flex flex-col items-center justify-center px-5 py-12 bg-[var(--dt-bg)] text-center">
      <BrandMark size="md" className="mb-8" />
      <p className="dt-mono text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--dt-text-muted)]">
        404
      </p>
      <h1 className="mt-2 text-[26px] font-semibold text-[var(--dt-text-primary)]">
        Page not found
      </h1>
      <p className="mt-2.5 text-[14.5px] text-[var(--dt-text-secondary)] max-w-[380px] leading-relaxed">
        The page you requested does not exist or may have been moved.
      </p>
      <Link
        to="/dashboard"
        className="mt-6 inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-[var(--dt-radius-sm)] text-[14px] font-medium bg-[var(--dt-accent)] text-[var(--dt-text-inverse)] hover:bg-[var(--dt-accent-hover)] transition-colors no-underline"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
        <span>Return to DocuTrace</span>
      </Link>
    </div>
  );
}

