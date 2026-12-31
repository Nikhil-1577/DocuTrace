import {
  MIN_RAG_QUESTION_LENGTH,
  type Citation,
  type SafeDocument,
} from '@docutrace/shared';
import {
  FileText,
  MessageSquarePlus,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  useToast,
} from '../components/ui';
import { ChatMessageItem } from '../features/chat/ChatMessageItem';
import { DocumentSelector } from '../features/chat/DocumentSelector';
import type { ChatMessage } from '../features/chat/types';
import { DocumentChunksModal } from '../features/documents/DocumentChunksModal';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ApiError } from '../services/apiClient';
import { documentsApi } from '../services/documentsApi';
import { ragApi } from '../services/ragApi';

function makeMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

const SAMPLE_PROMPTS = [
  'Summarize the key findings across the selected documents.',
  'What retention, SLA, or security policies are described?',
  'List any deadlines, requirements, or action items mentioned.',
] as const;

export function ChatPage() {
  useDocumentTitle('Chat');
  const { notify } = useToast();

  const [documents, setDocuments] = useState<SafeDocument[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);

  const [viewerState, setViewerState] = useState<{
    document: SafeDocument;
    chunkId: string;
    pageNumber: number;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const lastSubmittedQuestionRef = useRef<string>('');

  const readyDocuments = useMemo(
    () => documents.filter((doc) => doc.status === 'READY' && doc.chunkCount > 0),
    [documents],
  );

  const loadDocuments = useCallback(async () => {
    setDocsLoading(true);
    setDocsError(null);
    try {
      const res = await documentsApi.list();
      setDocuments(res.documents);
    } catch (err) {
      setDocsError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load your indexed documents.',
      );
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDocuments();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadDocuments]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const stopStreaming = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
    setMessages((prev) =>
      prev.map((msg) =>
        msg.status === 'streaming'
          ? {
              ...msg,
              status: 'done',
              content: msg.content || 'Response stopped by user.',
            }
          : msg,
      ),
    );
  }, []);

  const handleNewConversation = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setMessages([]);
    setInputError(null);
  }, []);

  const submitQuestion = useCallback(
    async (rawQuestion: string) => {
      const trimmed = rawQuestion.trim();
      if (trimmed.length < MIN_RAG_QUESTION_LENGTH) {
        setInputError(`Enter at least ${MIN_RAG_QUESTION_LENGTH} characters.`);
        return;
      }
      if (isStreaming || readyDocuments.length === 0) return;

      setInputError(null);
      setQuestion('');
      lastSubmittedQuestionRef.current = trimmed;

      const userMsgId = makeMessageId();
      const assistantMsgId = makeMessageId();
      const nowIso = new Date().toISOString();

      setMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          role: 'user',
          content: trimmed,
          status: 'done',
          createdAt: nowIso,
        },
        {
          id: assistantMsgId,
          role: 'assistant',
          content: '',
          status: 'streaming',
          createdAt: nowIso,
        },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);

      const payload = {
        question: trimmed,
        ...(selectedDocIds.length > 0 ? { documentIds: selectedDocIds } : {}),
      };

      const updateAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? updater(m) : m)),
        );
      };

      try {
        await ragApi.stream(
          payload,
          {
            onStart: (data) => {
              updateAssistant((m) => ({
                ...m,
                answerId: data.answerId,
                backend: data.backend,
                retrievedCount: data.retrievedCount,
                warning: data.warning,
              }));
            },
            onDelta: (delta) => {
              updateAssistant((m) => ({
                ...m,
                content: m.content + delta,
              }));
            },
            onCitations: (data) => {
              updateAssistant((m) => ({
                ...m,
                citations: data.citations,
                insufficientEvidence: data.insufficientEvidence,
              }));
            },
            onDone: (finalData) => {
              updateAssistant((m) => ({
                ...m,
                status: 'done',
                answerId: finalData.answerId,
                content: finalData.answer,
                citations: finalData.citations,
                insufficientEvidence: finalData.insufficientEvidence,
                backend: finalData.backend,
                warning: finalData.warning,
                retrievedCount: finalData.retrievedCount,
              }));
            },
            onError: (apiErr) => {
              updateAssistant((m) => ({
                ...m,
                status: 'error',
                errorMessage: apiErr.message,
              }));
            },
          },
          controller.signal,
        );

        // If stream ended cleanly without a terminal `done` or `error` frame, settle safely.
        updateAssistant((m) =>
          m.status === 'streaming'
            ? {
                ...m,
                status: m.content ? 'done' : 'error',
                errorMessage: m.content
                  ? undefined
                  : 'Stream ended before receiving a complete response.',
              }
            : m,
        );
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          err instanceof ApiError
            ? err.message
            : 'Unable to reach DocuTrace right now. Please try again.';
        updateAssistant((m) => ({
          ...m,
          status: 'error',
          errorMessage: message,
        }));
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsStreaming(false);
      }
    },
    [isStreaming, readyDocuments.length, selectedDocIds],
  );

  function handleFormSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void submitQuestion(question);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitQuestion(question);
    }
  }

  async function handleSelectCitation(citation: Citation, answerId?: string): Promise<void> {
    let targetDoc = documents.find((d) => d.id === citation.documentId);

    // Verify source metadata against /api/rag/answers/:id/sources if doc list didn't have it
    if (!targetDoc && answerId) {
      try {
        await ragApi.getAnswerSources(answerId);
        const docRes = await documentsApi.get(citation.documentId);
        targetDoc = docRes.document;
      } catch {
        // Handled below
      }
    }

    if (!targetDoc) {
      notify({
        variant: 'error',
        title: 'Document unavailable',
        description: 'This source document may have been deleted.',
      });
      return;
    }

    setViewerState({
      document: targetDoc,
      chunkId: citation.chunkId,
      pageNumber: citation.pageNumber,
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Phase 5 · Grounded Document Q&A"
        title="Chat"
        description="Ask questions across your indexed PDFs and verify every answer against its exact source page."
        actions={
          messages.length > 0 && (
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleNewConversation}
                leftIcon={<MessageSquarePlus className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />}
              >
                New conversation
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleNewConversation}
                leftIcon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />}
              >
                Clear
              </Button>
            </div>
          )
        }
      />

      {docsLoading ? (
        <div className="dt-card">
          <LoadingState label="Loading your indexed documents…" />
        </div>
      ) : docsError ? (
        <ErrorState
          title="Could not load documents"
          description={docsError}
          onRetry={() => void loadDocuments()}
        />
      ) : readyDocuments.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />}
          title="No indexed documents ready for chat"
          description="Upload and process at least one PDF document first. Once its status reaches Ready, you can ask questions with verified page-level citations here."
          action={
            <Link
              to="/documents"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-[var(--dt-radius-sm)] text-[14px] font-medium bg-[var(--dt-accent)] text-[var(--dt-text-inverse)] hover:bg-[var(--dt-accent-hover)] transition-colors no-underline shadow-[var(--dt-shadow-xs)]"
            >
              Go to Documents
            </Link>
          }
        />
      ) : (
        <>
          <DocumentSelector
            documents={readyDocuments}
            selectedIds={selectedDocIds}
            onChange={setSelectedDocIds}
            disabled={isStreaming}
          />

          <section
            aria-label="Conversation"
            className="flex flex-col gap-4 min-h-[320px]"
          >
            {messages.length === 0 ? (
              <div className="dt-card p-6 sm:p-8 flex flex-col items-center text-center">
                <h2 className="text-[17px] font-semibold text-[var(--dt-text-primary)]">
                  Ask a question grounded in your documents
                </h2>
                <p className="mt-1.5 text-[13.5px] text-[var(--dt-text-secondary)] max-w-[520px]">
                  DocuTrace retrieves relevant passages, streams an answer, and attaches clickable
                  page-level citations you can inspect directly.
                </p>

                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {SAMPLE_PROMPTS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => void submitQuestion(sample)}
                      className="text-left px-3.5 py-2 rounded-[var(--dt-radius-md)] text-[12.5px] text-[var(--dt-text-secondary)] bg-[var(--dt-surface-subtle)] border border-[var(--dt-border)] hover:border-[var(--dt-accent-border)] hover:text-[var(--dt-text-primary)] transition-colors cursor-pointer"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {messages.map((msg) => (
                  <ChatMessageItem
                    key={msg.id}
                    message={msg}
                    onSelectCitation={(c, ansId) => void handleSelectCitation(c, ansId)}
                    onRetry={
                      msg.status === 'error' && lastSubmittedQuestionRef.current
                        ? () => void submitQuestion(lastSubmittedQuestionRef.current)
                        : undefined
                    }
                  />
                ))}
                <div ref={threadEndRef} />
              </div>
            )}
          </section>

          {/* Question composer */}
          <form
            onSubmit={handleFormSubmit}
            className="dt-card p-3.5 sm:p-4 sticky bottom-4 z-10 flex flex-col gap-2.5 shadow-[var(--dt-shadow-sm)]"
          >
            {inputError && <Alert variant="error">{inputError}</Alert>}

            <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
              <div className="flex-1 min-w-0">
                <label htmlFor="chat-question-input" className="sr-only">
                  Ask a question about your documents
                </label>
                <textarea
                  id="chat-question-input"
                  rows={2}
                  value={question}
                  onChange={(e) => {
                    setQuestion(e.target.value);
                    if (inputError) setInputError(null);
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask a question about your selected PDFs… (Enter to send, Shift+Enter for new line)"
                  disabled={isStreaming}
                  className="w-full px-3.5 py-2.5 text-[14.5px] text-[var(--dt-text-primary)] bg-[var(--dt-bg)] border border-[var(--dt-border)] rounded-[var(--dt-radius-sm)] placeholder:text-[var(--dt-text-muted)] focus:outline-none focus:border-[var(--dt-accent)] focus:shadow-[var(--dt-focus-ring)] resize-y min-h-[56px] max-h-[180px] disabled:opacity-60"
                />
              </div>

              <div className="flex items-center justify-end gap-2 shrink-0">
                {isStreaming ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={stopStreaming}
                    leftIcon={<Square className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />}
                  >
                    Stop
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={question.trim().length < MIN_RAG_QUESTION_LENGTH}
                    leftIcon={<Send className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />}
                  >
                    Ask
                  </Button>
                )}
              </div>
            </div>
          </form>
        </>
      )}

      <DocumentChunksModal
        document={viewerState?.document ?? null}
        highlightChunkId={viewerState?.chunkId ?? null}
        initialPageNumber={viewerState?.pageNumber ?? null}
        onClose={() => setViewerState(null)}
      />
    </div>
  );
}
