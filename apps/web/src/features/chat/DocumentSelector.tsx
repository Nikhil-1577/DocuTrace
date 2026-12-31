import type { SafeDocument } from '@docutrace/shared';
import clsx from 'clsx';
import { Check, FileText, Filter } from 'lucide-react';

interface DocumentSelectorProps {
  documents: SafeDocument[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  disabled?: boolean;
}

export function DocumentSelector({
  documents,
  selectedIds,
  onChange,
  disabled = false,
}: DocumentSelectorProps) {
  const allSelected = selectedIds.length === 0;

  function toggleDocument(id: string): void {
    if (disabled) return;
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((item) => item !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  }

  return (
    <div className="dt-card p-3.5 sm:p-4 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--dt-text-secondary)]">
          <Filter className="h-3.5 w-3.5 text-[var(--dt-accent)]" strokeWidth={1.85} aria-hidden="true" />
          <span>Source scope</span>
          <span className="dt-mono text-[11.5px] text-[var(--dt-text-muted)]">
            {allSelected
              ? `All ${documents.length} ready`
              : `${selectedIds.length} of ${documents.length} selected`}
          </span>
        </div>

        {!allSelected && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange([])}
            className="text-[12px] font-medium text-[var(--dt-accent-text)] hover:underline cursor-pointer disabled:opacity-50"
          >
            Query all documents
          </button>
        )}
      </div>

      <div
        role="group"
        aria-label="Filter documents for this conversation"
        className="flex flex-wrap gap-2"
      >
        <button
          type="button"
          disabled={disabled}
          aria-pressed={allSelected}
          onClick={() => onChange([])}
          className={clsx(
            'inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-[var(--dt-radius-pill)] text-[12.5px] font-medium border transition-colors cursor-pointer',
            'disabled:opacity-60 disabled:cursor-not-allowed',
            allSelected
              ? 'bg-[var(--dt-accent)] text-[var(--dt-text-inverse)] border-transparent'
              : 'bg-[var(--dt-surface-subtle)] text-[var(--dt-text-secondary)] border-[var(--dt-border)] hover:border-[var(--dt-border-strong)] hover:text-[var(--dt-text-primary)]',
          )}
        >
          {allSelected && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />}
          <span>All indexed PDFs</span>
        </button>

        {documents.map((doc) => {
          const selected = selectedIds.includes(doc.id);
          return (
            <button
              key={doc.id}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => toggleDocument(doc.id)}
              title={`${doc.filename} (${doc.pageCount ?? '?'} pages)`}
              className={clsx(
                'inline-flex items-center gap-1.5 min-h-[34px] max-w-[240px] px-3 rounded-[var(--dt-radius-pill)] text-[12.5px] font-medium border transition-colors cursor-pointer',
                'disabled:opacity-60 disabled:cursor-not-allowed',
                selected
                  ? 'bg-[var(--dt-accent-soft)] text-[var(--dt-accent-text)] border-[var(--dt-accent)]'
                  : 'bg-[var(--dt-surface)] text-[var(--dt-text-secondary)] border-[var(--dt-border)] hover:bg-[var(--dt-surface-subtle)] hover:text-[var(--dt-text-primary)]',
              )}
            >
              <FileText className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">{doc.filename}</span>
              {doc.pageCount !== null && (
                <span className="dt-mono text-[11px] opacity-75 shrink-0">
                  {doc.pageCount}p
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
