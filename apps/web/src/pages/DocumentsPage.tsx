import type { SafeDocument } from '@docutrace/shared';
import { BookOpen, FileText, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  useToast,
} from '../components/ui';
import { DeleteDocumentModal } from '../features/documents/DeleteDocumentModal';
import { DocumentChunksModal } from '../features/documents/DocumentChunksModal';
import { DocumentStatusBadge } from '../features/documents/DocumentStatusBadge';
import { DocumentUploadPanel } from '../features/documents/DocumentUploadPanel';
import { formatFileSize, formatUploadDate } from '../features/documents/formatters';
import { SemanticSearchPanel } from '../features/documents/SemanticSearchPanel';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ApiError } from '../services/apiClient';
import { documentsApi } from '../services/documentsApi';

const ACTIVE_STATUSES = new Set(['QUEUED', 'PROCESSING', 'INDEXING']);

export function DocumentsPage() {
  useDocumentTitle('Documents');
  const { notify } = useToast();

  const [documents, setDocuments] = useState<SafeDocument[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<SafeDocument | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<SafeDocument | null>(null);

  const fetchDocuments = useCallback(async (mode: 'initial' | 'silent' | 'manual' = 'silent') => {
    if (mode === 'initial') setLoading(true);
    if (mode === 'manual') setRefreshing(true);

    try {
      const response = await documentsApi.list();
      setDocuments(response.documents);
      setTotal(response.total);
      setError(null);
    } catch (err) {
      if (mode !== 'silent') {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load your documents right now.',
        );
      }
    } finally {
      if (mode === 'initial') setLoading(false);
      if (mode === 'manual') setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchDocuments('initial');
  }, [fetchDocuments]);

  const hasActiveJobs = documents.some((doc) => ACTIVE_STATUSES.has(doc.status));
  const hasIndexedDocs = documents.some((doc) => doc.status === 'READY' && doc.chunkCount > 0);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void fetchDocuments('silent');
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, fetchDocuments]);

  function handleUploaded(filename: string): void {
    notify({
      variant: 'success',
      title: 'Document uploaded',
      description: `${filename} is queued for extraction and indexing.`,
    });
    void fetchDocuments('silent');
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!pendingDelete) return;
    setDeleting(true);
    const target = pendingDelete;

    try {
      await documentsApi.delete(target.id);
      setDocuments((prev) => prev.filter((item) => item.id !== target.id));
      setTotal((prev) => Math.max(0, prev - 1));
      setPendingDelete(null);
      notify({
        variant: 'info',
        title: 'Document deleted',
        description: `${target.filename}, its chunks, and stored file were removed.`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Delete failed',
        description:
          err instanceof ApiError
            ? err.message
            : 'Could not delete this document. Please try again.',
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        eyebrow="Phase 3 · PDF Intelligence Pipeline"
        title="Documents"
        description="Upload PDFs for page-by-page extraction, token-aware chunking, Gemini embeddings, and semantic search."
        actions={
          <Button
            variant="secondary"
            size="sm"
            isLoading={refreshing}
            onClick={() => void fetchDocuments('manual')}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />}
          >
            Refresh
          </Button>
        }
      />

      <DocumentUploadPanel onUploaded={handleUploaded} />

      <SemanticSearchPanel hasIndexedDocs={hasIndexedDocs} />

      <section aria-labelledby="documents-list-heading" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="documents-list-heading"
            className="text-[15px] font-semibold text-[var(--dt-text-primary)]"
          >
            Your library
            {!loading && !error && (
              <span className="ml-2 dt-mono text-[12.5px] font-normal text-[var(--dt-text-muted)]">
                {total}
              </span>
            )}
          </h2>
          {hasActiveJobs && (
            <span className="text-[12px] text-[var(--dt-accent-text)]">
              Updating status automatically…
            </span>
          )}
        </div>

        {loading ? (
          <div className="dt-card">
            <LoadingState label="Loading your documents…" />
          </div>
        ) : error ? (
          <ErrorState
            title="Could not load documents"
            description={error}
            onRetry={() => void fetchDocuments('initial')}
          />
        ) : documents.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />}
            title="No documents uploaded yet"
            description="Upload your first PDF above. Files are validated, extracted page by page, chunked, embedded, and indexed for semantic search."
          />
        ) : (
          <div className="dt-card overflow-hidden">
            {/* Desktop table view */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--dt-border)] bg-[var(--dt-surface-subtle)]">
                    <th className="py-3 px-5 text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--dt-text-muted)]">
                      Filename
                    </th>
                    <th className="py-3 px-4 text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--dt-text-muted)]">
                      Status
                    </th>
                    <th className="py-3 px-4 text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--dt-text-muted)]">
                      Pages / Chunks
                    </th>
                    <th className="py-3 px-4 text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--dt-text-muted)]">
                      Size
                    </th>
                    <th className="py-3 px-4 text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--dt-text-muted)]">
                      Uploaded
                    </th>
                    <th className="py-3 px-5 text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--dt-text-muted)] text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--dt-border-subtle)]">
                  {documents.map((doc) => (
                    <tr
                      key={doc.id}
                      className="hover:bg-[var(--dt-surface-subtle)]/55 transition-colors"
                    >
                      <td className="py-3.5 px-5 max-w-[300px]">
                        <div className="flex items-center gap-3 min-w-0">
                          <FileText
                            className="h-4 w-4 text-[var(--dt-accent)] shrink-0"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p
                              className="text-[14px] font-medium text-[var(--dt-text-primary)] truncate"
                              title={doc.filename}
                            >
                              {doc.filename}
                            </p>
                            {doc.error && (
                              <p
                                className="text-[12px] text-[var(--dt-error)] truncate mt-0.5"
                                title={doc.error.message}
                              >
                                {doc.error.message}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-col gap-1 items-start">
                          <DocumentStatusBadge status={doc.status} />
                          {doc.indexedAt && (
                            <span className="text-[11px] text-[var(--dt-success)]">
                              Indexed
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 dt-mono text-[12.5px] text-[var(--dt-text-secondary)] whitespace-nowrap">
                        {doc.pageCount !== null ? `${doc.pageCount}p` : '—'}
                        {' / '}
                        {doc.chunkCount > 0 ? `${doc.chunkCount}c` : '—'}
                      </td>
                      <td className="py-3.5 px-4 dt-mono text-[13px] text-[var(--dt-text-secondary)] whitespace-nowrap">
                        {formatFileSize(doc.sizeBytes)}
                      </td>
                      <td className="py-3.5 px-4 text-[13px] text-[var(--dt-text-secondary)] whitespace-nowrap">
                        {formatUploadDate(doc.createdAt)}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {doc.chunkCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            aria-label={`View extracted chunks for ${doc.filename}`}
                            title="View extracted chunks"
                            className="inline-flex items-center justify-center h-9 w-9 mr-1 rounded-[var(--dt-radius-sm)] text-[var(--dt-text-muted)] hover:text-[var(--dt-accent)] hover:bg-[var(--dt-accent-soft)] transition-colors cursor-pointer"
                          >
                            <BookOpen className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPendingDelete(doc)}
                          aria-label={`Delete ${doc.filename}`}
                          title="Delete document"
                          className="inline-flex items-center justify-center h-9 w-9 rounded-[var(--dt-radius-sm)] text-[var(--dt-text-muted)] hover:text-[var(--dt-error)] hover:bg-[var(--dt-error-bg)] transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile stacked list view */}
            <ul className="md:hidden divide-y divide-[var(--dt-border-subtle)] m-0 p-0 list-none">
              {documents.map((doc) => (
                <li key={doc.id} className="p-4 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <FileText
                        className="h-4 w-4 text-[var(--dt-accent)] shrink-0 mt-1"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-[14px] font-medium text-[var(--dt-text-primary)] break-words leading-snug">
                          {doc.filename}
                        </p>
                        <p className="mt-1 text-[12px] text-[var(--dt-text-muted)]">
                          <span className="dt-mono">{formatFileSize(doc.sizeBytes)}</span>
                          {' · '}
                          <span>{formatUploadDate(doc.createdAt)}</span>
                        </p>
                        {(doc.pageCount !== null || doc.chunkCount > 0) && (
                          <p className="mt-0.5 dt-mono text-[11.5px] text-[var(--dt-text-secondary)]">
                            {doc.pageCount !== null ? `${doc.pageCount} page(s)` : 'Pages pending'}
                            {' · '}
                            {doc.chunkCount} chunk(s)
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center shrink-0">
                      {doc.chunkCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(doc)}
                          aria-label={`View extracted chunks for ${doc.filename}`}
                          className="flex h-11 w-11 -m-1 items-center justify-center rounded-[var(--dt-radius-sm)] text-[var(--dt-text-muted)] hover:text-[var(--dt-accent)] hover:bg-[var(--dt-accent-soft)] transition-colors cursor-pointer"
                        >
                          <BookOpen className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPendingDelete(doc)}
                        aria-label={`Delete ${doc.filename}`}
                        className="flex h-11 w-11 -m-1 items-center justify-center rounded-[var(--dt-radius-sm)] text-[var(--dt-text-muted)] hover:text-[var(--dt-error)] hover:bg-[var(--dt-error-bg)] transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <DocumentStatusBadge status={doc.status} />
                    {doc.indexedAt && (
                      <span className="text-[11.5px] font-medium text-[var(--dt-success)]">
                        Indexed
                      </span>
                    )}
                    {doc.error && (
                      <span className="text-[12px] text-[var(--dt-error)]">
                        {doc.error.message}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <DocumentChunksModal document={previewDoc} onClose={() => setPreviewDoc(null)} />

      <DeleteDocumentModal
        document={pendingDelete}
        isDeleting={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
