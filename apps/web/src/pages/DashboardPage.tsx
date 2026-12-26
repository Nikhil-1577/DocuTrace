import type { HealthResponse } from '@docutrace/shared';
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  FilePlus2,
  FileSearch,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, PageHeader } from '../components/ui';
import { useAuth } from '../features/auth/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { authApi } from '../services/authApi';
import { documentsApi } from '../services/documentsApi';

function formatMemberSince(isoDate: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(isoDate));
  } catch {
    return 'Active';
  }
}

const workflowSteps = [
  {
    number: '01',
    icon: FilePlus2,
    title: 'Upload source PDFs',
    description:
      'Add reports, specs, or research papers to your private library with asynchronous ingestion.',
  },
  {
    number: '02',
    icon: Layers,
    title: 'Index every page',
    description:
      'Extract text page by page, split into semantic chunks, and store embeddings for vector search.',
  },
  {
    number: '03',
    icon: BookOpenCheck,
    title: 'Verify with citations',
    description:
      'Ask focused questions and stream answers linked directly to the exact source page and excerpt.',
  },
] as const;

export function DashboardPage() {
  useDocumentTitle('Overview');
  const { user } = useAuth();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [docCount, setDocCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    authApi
      .health()
      .then((res) => {
        if (active) setHealth(res);
      })
      .catch(() => {
        if (active) {
          setHealth({
            status: 'degraded',
            database: 'disconnected',
            timestamp: new Date().toISOString(),
          });
        }
      });

    documentsApi
      .list()
      .then((res) => {
        if (active) setDocCount(res.total);
      })
      .catch(() => {
        if (active) setDocCount(null);
      });

    return () => {
      active = false;
    };
  }, []);

  const isHealthy = health?.status === 'ok' && health.database === 'connected';

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Phase 2 · Uploads & Background Processing"
        title="Overview"
        description={
          user
            ? `Signed in as ${user.email}. Your account and session infrastructure are active.`
            : 'Your DocuTrace workspace foundation is ready.'
        }
        actions={
          <span
            className="inline-flex items-center gap-2 min-h-[34px] px-3 rounded-[var(--dt-radius-pill)] text-[12.5px] font-medium bg-[var(--dt-surface)] border border-[var(--dt-border)] text-[var(--dt-text-secondary)]"
            aria-live="polite"
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor:
                  health === null
                    ? 'var(--dt-border-strong)'
                    : isHealthy
                      ? 'var(--dt-success)'
                      : 'var(--dt-error)',
              }}
            />
            <span>
              {health === null
                ? 'Checking API status'
                : isHealthy
                  ? 'API & database connected'
                  : 'Service degraded'}
            </span>
          </span>
        }
      />

      {/* Quiet readiness strip */}
      <section aria-label="Workspace readiness" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="dt-card p-5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-[var(--dt-text-muted)]">
              Account status
            </span>
            <CheckCircle2
              className="h-4 w-4 text-[var(--dt-success)] shrink-0"
              strokeWidth={1.85}
              aria-hidden="true"
            />
          </div>
          <p className="text-[16px] font-semibold text-[var(--dt-text-primary)]">Verified</p>
          <p className="text-[12.5px] text-[var(--dt-text-muted)]">
            {user ? `Created ${formatMemberSince(user.createdAt)}` : 'Active account'}
          </p>
        </div>

        <div className="dt-card p-5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-[var(--dt-text-muted)]">
              Session security
            </span>
            <ShieldCheck
              className="h-4 w-4 text-[var(--dt-accent)] shrink-0"
              strokeWidth={1.85}
              aria-hidden="true"
            />
          </div>
          <p className="text-[16px] font-semibold text-[var(--dt-text-primary)]">
            Rotating tokens
          </p>
          <p className="text-[12.5px] text-[var(--dt-text-muted)]">
            HttpOnly cookie with reuse detection
          </p>
        </div>

        <div className="dt-card p-5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-[var(--dt-text-muted)]">
              Documents
            </span>
            <Layers
              className="h-4 w-4 text-[var(--dt-accent)] shrink-0"
              strokeWidth={1.85}
              aria-hidden="true"
            />
          </div>
          <p className="text-[16px] font-semibold text-[var(--dt-text-primary)] tabular-nums">
            {docCount === null ? '—' : `${docCount} uploaded`}
          </p>
          <p className="text-[12.5px] text-[var(--dt-text-muted)]">
            Verified asynchronously by worker
          </p>
        </div>
      </section>

      {/* Primary CTA panel */}
      <EmptyState
        icon={<FileSearch className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />}
        title={
          docCount && docCount > 0
            ? 'Manage your uploaded PDF documents'
            : 'Upload your first PDF document'
        }
        description="Uploaded PDFs are validated by MIME type and binary signature, saved outside the public web root, and verified asynchronously by the DocuTrace background worker. Text extraction, embeddings, and citation-grounded chat arrive in Phase 3."
        action={
          <Link
            to="/documents"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-[var(--dt-radius-sm)] text-[14px] font-medium bg-[var(--dt-accent)] text-[var(--dt-text-inverse)] hover:bg-[var(--dt-accent-hover)] transition-colors no-underline shadow-[var(--dt-shadow-xs)]"
          >
            <FilePlus2 className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            <span>{docCount && docCount > 0 ? 'Open documents' : 'Upload PDF'}</span>
            <ArrowRight className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </Link>
        }
      />

      {/* Restrained 3-step editorial workflow overview */}
      <section aria-labelledby="how-it-works-heading" className="pt-2">
        <h2
          id="how-it-works-heading"
          className="text-[15px] font-semibold text-[var(--dt-text-primary)] mb-4"
        >
          How DocuTrace will work
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 border-t border-[var(--dt-border)]">
          {workflowSteps.map((step, index) => {
            const Icon = step.icon;
            return (
              <div
                key={step.number}
                className={
                  index === 0
                    ? 'py-6 md:pr-6 border-b md:border-b-0 md:border-r border-[var(--dt-border)]'
                    : index === 1
                      ? 'py-6 md:px-6 border-b md:border-b-0 md:border-r border-[var(--dt-border)]'
                      : 'py-6 md:pl-6'
                }
              >
                <div className="flex items-center justify-between mb-3">
                  <span className="dt-mono text-[12px] font-medium text-[var(--dt-text-muted)]">
                    {step.number}
                  </span>
                  <Icon
                    className="h-4 w-4 text-[var(--dt-accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </div>
                <h3 className="text-[15px] font-semibold text-[var(--dt-text-primary)]">
                  {step.title}
                </h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--dt-text-secondary)]">
                  {step.description}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

