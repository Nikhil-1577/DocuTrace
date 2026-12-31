import type { Citation } from '@docutrace/shared';
import { BookOpen, FileText } from 'lucide-react';

interface CitationListProps {
  citations: Citation[];
  onSelectCitation: (citation: Citation) => void;
}

export function CitationList({ citations, onSelectCitation }: CitationListProps) {
  if (citations.length === 0) return null;

  return (
    <div className="mt-3.5 pt-3 border-t border-[var(--dt-border-subtle)]">
      <p className="text-[11.5px] font-medium uppercase tracking-[0.05em] text-[var(--dt-text-muted)] mb-2">
        Grounded sources ({citations.length})
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {citations.map((citation) => (
          <button
            key={`${citation.chunkId}-${citation.index}`}
            type="button"
            onClick={() => onSelectCitation(citation)}
            className="group text-left p-3 rounded-[var(--dt-radius-md)] border border-[var(--dt-border)] bg-[var(--dt-bg)] hover:bg-[var(--dt-surface-subtle)] hover:border-[var(--dt-accent-border)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:shadow-[var(--dt-focus-ring)]"
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="dt-mono inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-[var(--dt-radius-xs)] text-[11px] font-semibold bg-[var(--dt-accent-soft)] text-[var(--dt-accent-text)] border border-[var(--dt-accent-border)] shrink-0">
                  [{citation.index}]
                </span>
                <FileText
                  className="h-3.5 w-3.5 text-[var(--dt-accent)] shrink-0"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="text-[12.5px] font-medium text-[var(--dt-text-primary)] truncate">
                  {citation.filename}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="dt-mono text-[11px] font-medium px-1.5 py-0.5 rounded-[var(--dt-radius-xs)] bg-[var(--dt-surface)] text-[var(--dt-text-secondary)] border border-[var(--dt-border)]">
                  p. {citation.pageNumber}
                </span>
                <BookOpen
                  className="h-3.5 w-3.5 text-[var(--dt-text-muted)] group-hover:text-[var(--dt-accent)] transition-colors"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </div>
            </div>

            <p className="text-[12px] leading-relaxed text-[var(--dt-text-secondary)] line-clamp-2 break-words">
              {citation.excerpt}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}
