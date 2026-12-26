import type { SafeDocument } from '@docutrace/shared';
import { AlertTriangle, X } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '../../components/ui';

interface DeleteDocumentModalProps {
  document: SafeDocument | null;
  isDeleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteDocumentModal({
  document: targetDoc,
  isDeleting,
  onCancel,
  onConfirm,
}: DeleteDocumentModalProps) {
  useEffect(() => {
    if (!targetDoc) return;

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !isDeleting) {
        onCancel();
      }
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [targetDoc, isDeleting, onCancel]);

  if (!targetDoc) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        onClick={() => {
          if (!isDeleting) onCancel();
        }}
        className="fixed inset-0 bg-[#16181a]/35 transition-opacity"
      />

      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-doc-title"
        aria-describedby="delete-doc-desc"
        className="relative z-10 w-full max-w-[440px] rounded-[var(--dt-radius-lg)] bg-[var(--dt-surface)] border border-[var(--dt-border)] shadow-[var(--dt-shadow-md)] p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--dt-radius-md)] bg-[var(--dt-error-bg)] border border-[var(--dt-error-border)] text-[var(--dt-error)]">
            <AlertTriangle className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
          </div>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            aria-label="Close dialog"
            className="flex h-9 w-9 items-center justify-center rounded-[var(--dt-radius-xs)] text-[var(--dt-text-muted)] hover:bg-[var(--dt-surface-subtle)] hover:text-[var(--dt-text-primary)] cursor-pointer disabled:opacity-50"
          >
            <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <h2
          id="delete-doc-title"
          className="mt-4 text-[17px] font-semibold text-[var(--dt-text-primary)]"
        >
          Delete document?
        </h2>

        <p
          id="delete-doc-desc"
          className="mt-2 text-[14px] leading-relaxed text-[var(--dt-text-secondary)]"
        >
          This permanently removes{' '}
          <span className="font-medium text-[var(--dt-text-primary)] break-words">
            {targetDoc.filename}
          </span>
          , its stored PDF file, and any associated processing jobs. This action cannot be
          undone.
        </p>

        <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
          <Button variant="secondary" disabled={isDeleting} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="danger"
            isLoading={isDeleting}
            loadingText="Deleting…"
            onClick={onConfirm}
          >
            Delete document
          </Button>
        </div>
      </div>
    </div>
  );
}

