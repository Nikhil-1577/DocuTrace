import type { SafeChunk, SafeDocument } from '@docutrace/shared';
import { FileText, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert, LoadingState } from '../../components/ui';
import { ApiError } from '../../services/apiClient';
import { documentsApi } from '../../services/documentsApi';

interface DocumentChunksModalProps {
  document: SafeDocument | null;
  onClose: () => void;
}

export function DocumentChunksModal({ document: targetDoc, onClose }: DocumentChunksModalProps) {
  const [chunks, setChunks] = useState<SafeChunk[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!targetDoc) return;

    let active = true;
    setLoading(true);
    setError(null);
    setChunks([]);

    documentsApi
      .getChunks(targetDoc.id, { limit: 100 })
      .then((res) => {
        if (!active) return;
        setChunks(res.chunks);
        setTotal(res.total);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load extracted chunks for this document.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);

    return () => {
      active = false;
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [targetDoc, onClose]);

  if (!targetDoc) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-[#16181a]/35 transition-opacity"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="chunks-modal-title"
        className="relative z-10 w-full max-w-[760px] max-h-[85vh] flex flex-col rounded-[var(--dt-radius-lg)] bg-[var(--dt-surface)] border border-[var(--dt-border)] shadow-[var(--dt-shadow-md)] overflow-hidden"
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[var(--dt-border)] bg-[var(--dt-surface-subtle)]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--dt-radius-sm)] bg-[var(--dt-surface)] border border-[var(--dt-border)] text-[var(--dt-accent)]">
              <FileText className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="chunks-modal-title"
                className="text-[16px] font-semibold text-[var(--dt-text-primary)] truncate"
              >
                {targetDoc.filename}
              </h2>
              <p className="mt-0.5 text-[12.5px] text-[var(--dt-text-secondary)]">
                {targetDoc.pageCount !== null ? `${targetDoc.pageCount} page(s)` : 'Pages pending'}
                {' · '}
                {total} chunk(s)
                {targetDoc.embeddingModel ? ` · ${targetDoc.embeddingModel} (${targetDoc.embeddingDimensions}d)` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close extracted content preview"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--dt-radius-xs)] text-[var(--dt-text-muted)] hover:bg-[var(--dt-surface-hover)] hover:text-[var(--dt-text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-3">
          {loading ? (
            <LoadingState label="Loading extracted chunks…" />
          ) : error ? (
            <Alert variant="error">{error}</Alert>
          ) : chunks.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-[14px] text-[var(--dt-text-secondary)]">
                No extracted chunks are stored yet for this document.
              </p>
            </div>
          ) : (
            chunks.map((chunk) => (
              <article
                key={chunk.id}
                className="p-4 rounded-[var(--dt-radius-md)] border border-[var(--dt-border)] bg-[var(--dt-bg)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="dt-mono text-[11.5px] font-medium px-2 py-0.5 rounded-[var(--dt-radius-xs)] bg-[var(--dt-accent-soft)] text-[var(--dt-accent-text)] border border-[var(--dt-accent-border)]">
                    Page {chunk.pageNumber}
                  </span>
                  <span className="dt-mono text-[11.5px] text-[var(--dt-text-muted)]">
                    Chunk #{chunk.chunkIndex + 1} · ~{chunk.tokenCount} tokens
                  </span>
                </div>
                <p className="text-[13.5px] leading-relaxed text-[var(--dt-text-primary)] whitespace-pre-wrap break-words">
                  {chunk.text}
                </p>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
