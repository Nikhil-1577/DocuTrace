import type { SemanticSearchResponse } from '@docutrace/shared';
import { FileText, Search } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Input } from '../../components/ui';
import { ApiError } from '../../services/apiClient';
import { documentsApi } from '../../services/documentsApi';

export function SemanticSearchPanel({ hasIndexedDocs }: { hasIndexedDocs: boolean }) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<SemanticSearchResponse | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setError('Enter at least 2 characters to search your indexed documents.');
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const res = await documentsApi.search({ query: trimmed, topK: 6 });
      setResponse(res);
    } catch (err) {
      setResponse(null);
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to run semantic search right now.',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-labelledby="semantic-search-heading"
      className="dt-card p-5 sm:p-6 flex flex-col gap-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2
            id="semantic-search-heading"
            className="text-[15px] font-semibold text-[var(--dt-text-primary)]"
          >
            Semantic search
          </h2>
          <p className="mt-0.5 text-[13px] text-[var(--dt-text-secondary)]">
            Find matching passages across your indexed PDFs with exact source page numbers.
          </p>
        </div>
        {response && (
          <span className="inline-flex self-start sm:self-auto items-center px-2.5 py-1 rounded-[var(--dt-radius-pill)] text-[11.5px] font-medium border border-[var(--dt-border)] bg-[var(--dt-surface-subtle)] text-[var(--dt-text-secondary)]">
            {response.backend === 'atlas_vector_search'
              ? 'Atlas Vector Search'
              : 'Dev cosine fallback'}
          </span>
        )}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1 min-w-0">
          <Search
            className="pointer-events-none h-4 w-4 text-[var(--dt-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              hasIndexedDocs
                ? 'Search passages by meaning (e.g., retention policy or SLA terms)…'
                : 'Index a PDF first, then search its contents by meaning…'
            }
            aria-label="Semantic search query"
            className="pl-10"
            disabled={loading}
          />
        </div>
        <Button type="submit" variant="primary" isLoading={loading} loadingText="Searching…">
          Search
        </Button>
      </form>

      {error && <Alert variant="error">{error}</Alert>}

      {response?.warning && <Alert variant="info">{response.warning}</Alert>}

      {response && response.results.length === 0 && (
        <p className="text-[13.5px] text-[var(--dt-text-secondary)] py-2">
          No matching passages were found in your indexed documents.
        </p>
      )}

      {response && response.results.length > 0 && (
        <ul className="m-0 p-0 list-none flex flex-col gap-3 pt-1">
          {response.results.map((item) => (
            <li
              key={item.chunkId}
              className="p-4 rounded-[var(--dt-radius-md)] border border-[var(--dt-border)] bg-[var(--dt-bg)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText
                    className="h-3.5 w-3.5 text-[var(--dt-accent)] shrink-0"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <span className="text-[13px] font-medium text-[var(--dt-text-primary)] truncate">
                    {item.filename}
                  </span>
                  <span className="dt-mono text-[11px] font-medium px-2 py-0.5 rounded-[var(--dt-radius-xs)] bg-[var(--dt-accent-soft)] text-[var(--dt-accent-text)] border border-[var(--dt-accent-border)] shrink-0">
                    p. {item.pageNumber}
                  </span>
                </div>
                <span className="dt-mono text-[11.5px] text-[var(--dt-text-muted)]">
                  score {item.score.toFixed(3)}
                </span>
              </div>
              <p className="text-[13.5px] leading-relaxed text-[var(--dt-text-secondary)] whitespace-pre-wrap break-words">
                {item.text}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
