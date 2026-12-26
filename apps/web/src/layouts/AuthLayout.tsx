import { FileText, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { BrandMark } from '../components/ui';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthLayout({ title, subtitle, children }: AuthLayoutProps) {
  return (
    <div className="min-h-[100svh] grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] bg-[var(--dt-bg)]">
      {/* Left editorial brand column (desktop) */}
      <aside className="hidden lg:flex flex-col justify-between p-12 xl:p-16 bg-[var(--dt-surface-subtle)] border-r border-[var(--dt-border)]">
        <BrandMark size="md" />

        <div className="max-w-[440px]">
          <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--dt-accent-text)] mb-4">
            Grounded document intelligence
          </p>
          <h2 className="text-[30px] xl:text-[34px] font-semibold tracking-[-0.03em] leading-[1.18] text-[var(--dt-text-primary)]">
            Every answer traced to its exact source page.
          </h2>
          <p className="mt-4 text-[15px] leading-relaxed text-[var(--dt-text-secondary)]">
            DocuTrace is built for careful reading. Upload complex documents, ask focused
            questions, and verify claims against the original paragraph and page number.
          </p>

          {/* Restrained static citation motif — shows the product concept honestly */}
          <div
            aria-hidden="true"
            className="mt-9 rounded-[var(--dt-radius-lg)] bg-[var(--dt-surface)] border border-[var(--dt-border)] p-5 shadow-[var(--dt-shadow-xs)]"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--dt-border-subtle)]">
              <div className="flex items-center gap-2 min-w-0">
                <FileText
                  className="h-4 w-4 text-[var(--dt-accent)] shrink-0"
                  strokeWidth={1.75}
                />
                <span className="text-[12.5px] font-medium text-[var(--dt-text-primary)] truncate">
                  Q4_Architecture_Review.pdf
                </span>
              </div>
              <span className="dt-mono text-[11px] font-medium px-2 py-0.5 rounded-[var(--dt-radius-xs)] bg-[var(--dt-accent-soft)] text-[var(--dt-accent-text)] border border-[var(--dt-accent-border)] shrink-0">
                p. 14
              </span>
            </div>
            <p className="mt-3.5 text-[13px] leading-relaxed text-[var(--dt-text-secondary)]">
              “Retention windows default to seven days for rotated session families, with
              automatic revocation when a superseded token is presented.”
            </p>
            <div className="mt-3.5 flex items-center gap-2 text-[11.5px] text-[var(--dt-text-muted)]">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--dt-accent-marker)]" />
              <span>Preview of Phase 2 page-level citation grounding</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[13px] text-[var(--dt-text-muted)]">
          <ShieldCheck className="h-4 w-4 text-[var(--dt-accent)] shrink-0" strokeWidth={1.75} />
          <span>Protected with Argon2id hashing and rotating sessions</span>
        </div>
      </aside>

      {/* Right form column */}
      <div className="flex flex-col min-h-[100svh]">
        <header className="flex lg:hidden items-center justify-between px-5 sm:px-8 h-16 border-b border-[var(--dt-border)] bg-[var(--dt-surface)]">
          <BrandMark size="sm" />
        </header>

        <main
          id="main-content"
          className="flex-1 flex items-center justify-center px-5 py-10 sm:px-8 sm:py-12"
        >
          <div className="w-full max-w-[408px]">
            <div className="mb-7">
              <h1 className="text-[24px] sm:text-[26px] font-semibold tracking-[-0.025em] text-[var(--dt-text-primary)]">
                {title}
              </h1>
              <p className="mt-2 text-[14.5px] text-[var(--dt-text-secondary)] leading-relaxed">
                {subtitle}
              </p>
            </div>

            <div className="bg-[var(--dt-surface)] border border-[var(--dt-border)] rounded-[var(--dt-radius-lg)] p-6 sm:p-7 shadow-[var(--dt-shadow-xs)]">
              {children}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

