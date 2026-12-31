import type {
  ApiErrorResponse,
  Citation,
  ErrorCode,
  RagAnswerResponse,
  RagAnswerSourcesResponse,
  RagQueryInput,
  SearchBackend,
} from '@docutrace/shared';
import { ApiError, apiRequest, getAccessToken, refreshAccessToken } from './apiClient';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface RagStreamHandlers {
  onStart?: (data: {
    answerId: string;
    question: string;
    backend: SearchBackend;
    retrievedCount: number;
    warning?: string;
  }) => void;
  onDelta?: (text: string) => void;
  onCitations?: (data: { citations: Citation[]; insufficientEvidence: boolean }) => void;
  onDone?: (data: RagAnswerResponse) => void;
  onError?: (err: ApiError) => void;
}

async function parseFetchError(response: Response): Promise<ApiError> {
  try {
    const data = (await response.json()) as Partial<ApiErrorResponse>;
    if (data?.error?.message) {
      return new ApiError({
        status: response.status,
        code: data.error.code ?? 'INTERNAL_ERROR',
        message: data.error.message,
        details: data.error.details,
        requestId: data.error.requestId,
      });
    }
  } catch {
    // Non-JSON error body
  }
  return new ApiError({
    status: response.status,
    code: 'INTERNAL_ERROR',
    message: 'Unable to complete your request right now. Please try again.',
  });
}

function dispatchSseFrame(frame: string, handlers: RagStreamHandlers): void {
  const lines = frame.split(/\r?\n/);
  let eventName = '';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (!eventName || dataLines.length === 0) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(dataLines.join('\n'));
  } catch {
    return;
  }

  switch (eventName) {
    case 'start':
      handlers.onStart?.(
        parsed as {
          answerId: string;
          question: string;
          backend: SearchBackend;
          retrievedCount: number;
          warning?: string;
        },
      );
      break;
    case 'delta':
      handlers.onDelta?.(String((parsed as { text?: unknown }).text ?? ''));
      break;
    case 'citations':
      handlers.onCitations?.(
        parsed as { citations: Citation[]; insufficientEvidence: boolean },
      );
      break;
    case 'done':
      handlers.onDone?.(parsed as RagAnswerResponse);
      break;
    case 'error': {
      const errData = parsed as {
        code?: ErrorCode;
        message?: string;
        requestId?: string;
      };
      handlers.onError?.(
        new ApiError({
          status: 500,
          code: errData.code ?? 'INTERNAL_ERROR',
          message: errData.message ?? 'Answer generation failed.',
          requestId: errData.requestId,
        }),
      );
      break;
    }
  }
}

export const ragApi = {
  query(input: Partial<RagQueryInput> & { question: string }): Promise<RagAnswerResponse> {
    return apiRequest<RagAnswerResponse>('/api/rag/query', {
      method: 'POST',
      body: input,
    });
  },

  getAnswerSources(answerId: string): Promise<RagAnswerSourcesResponse> {
    return apiRequest<RagAnswerSourcesResponse>(
      `/api/rag/answers/${encodeURIComponent(answerId)}/sources`,
      { method: 'GET' },
    );
  },

  async stream(
    input: Partial<RagQueryInput> & { question: string },
    handlers: RagStreamHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    const executeFetch = (token: string | null) =>
      fetch(`${API_BASE_URL}/api/rag/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify(input),
        signal,
      });

    let response: Response;
    try {
      response = await executeFetch(getAccessToken());
      if (response.status === 401) {
        const nextToken = await refreshAccessToken();
        if (nextToken) {
          response = await executeFetch(nextToken);
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      throw new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Unable to reach DocuTrace servers. Check your connection and try again.',
      });
    }

    if (!response.ok) {
      throw await parseFetchError(response);
    }

    if (!response.body) {
      throw new ApiError({
        status: 500,
        code: 'INTERNAL_ERROR',
        message: 'Streaming response body is unavailable.',
      });
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          if (frame.trim()) {
            dispatchSseFrame(frame, handlers);
          }
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        dispatchSseFrame(buffer, handlers);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      throw new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Connection interrupted while streaming the answer.',
      });
    } finally {
      reader.releaseLock();
    }
  },
};
