import type { Citation } from '@docutrace/shared';
import { AlertCircle, Info, Loader2, RotateCcw, Sparkles, User } from 'lucide-react';
import { Alert } from '../../components/ui';
import { CitationList } from './CitationList';
import type { ChatMessage } from './types';

interface ChatMessageItemProps {
  message: ChatMessage;
  onSelectCitation: (citation: Citation, answerId?: string) => void;
  onRetry?: () => void;
}

export function ChatMessageItem({
  message,
  onSelectCitation,
  onRetry,
}: ChatMessageItemProps) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] sm:max-w-[75%] flex items-start gap-2.5">
          <div className="px-4 py-3 rounded-[var(--dt-radius-lg)] bg-[var(--dt-accent)] text-[var(--dt-text-inverse)] text-[14.5px] leading-relaxed whitespace-pre-wrap break-words shadow-[var(--dt-shadow-xs)]">
            {message.content}
          </div>
          <span
            aria-hidden="true"
            className="hidden sm:flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--dt-surface-subtle)] border border-[var(--dt-border)] text-[var(--dt-text-secondary)] mt-0.5"
          >
            <User className="h-4 w-4" strokeWidth={1.75} />
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="w-full max-w-[96%] sm:max-w-[88%] flex items-start gap-3">
        <span
          aria-hidden="true"
          className="hidden sm:flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--dt-accent-soft)] border border-[var(--dt-accent-border)] text-[var(--dt-accent)] mt-0.5"
        >
          <Sparkles className="h-4 w-4" strokeWidth={1.75} />
        </span>

        <div className="min-w-0 flex-1 dt-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="text-[12px] font-medium text-[var(--dt-text-muted)]">
              DocuTrace
            </span>

            <div className="flex flex-wrap items-center gap-2">
              {message.backend && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-[var(--dt-radius-pill)] text-[11px] font-medium border border-[var(--dt-border)] bg-[var(--dt-surface-subtle)] text-[var(--dt-text-secondary)]">
                  {message.backend === 'atlas_vector_search'
                    ? 'Atlas Vector Search'
                    : 'Dev cosine fallback'}
                </span>
              )}
              {message.status === 'streaming' && (
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--dt-accent-text)]">
                  <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} aria-hidden="true" />
                  <span>Generating…</span>
                </span>
              )}
            </div>
          </div>

          {message.status === 'error' ? (
            <div className="flex flex-col gap-3">
              <Alert variant="error">
                <div className="flex items-start justify-between gap-3">
                  <span>{message.errorMessage ?? 'Unable to generate an answer.'}</span>
                </div>
              </Alert>
              {onRetry && (
                <div>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--dt-accent-text)] hover:underline cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
                    <span>Try again</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {message.content ? (
                <div className="text-[14.5px] leading-[1.65] text-[var(--dt-text-primary)] whitespace-pre-wrap break-words">
                  {message.content}
                  {message.status === 'streaming' && (
                    <span
                      aria-hidden="true"
                      className="inline-block w-1.5 h-4 ml-1 align-text-bottom bg-[var(--dt-accent)] animate-pulse rounded-[1px]"
                    />
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[13.5px] text-[var(--dt-text-muted)] py-1">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--dt-accent)]" aria-hidden="true" />
                  <span>Retrieving relevant passages…</span>
                </div>
              )}

              {message.status === 'done' && message.insufficientEvidence && (
                <div className="mt-3 flex items-start gap-2 px-3 py-2.5 rounded-[var(--dt-radius-sm)] bg-[var(--dt-warning-bg)] border border-[var(--dt-warning-border)] text-[12.5px] text-[var(--dt-warning)]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.85} aria-hidden="true" />
                  <span>
                    Insufficient evidence found in the selected documents for a fully grounded answer.
                  </span>
                </div>
              )}

              {message.warning && (
                <div className="mt-3 flex items-start gap-2 px-3 py-2 rounded-[var(--dt-radius-sm)] bg-[var(--dt-accent-soft)]/60 border border-[var(--dt-accent-border)] text-[12px] text-[var(--dt-accent-text)]">
                  <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" strokeWidth={1.85} aria-hidden="true" />
                  <span>{message.warning}</span>
                </div>
              )}

              {message.citations && message.citations.length > 0 && (
                <CitationList
                  citations={message.citations}
                  onSelectCitation={(citation) =>
                    onSelectCitation(citation, message.answerId)
                  }
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
