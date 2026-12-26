import { GoogleGenAI } from '@google/genai';

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export type EmbeddingErrorCode =
  | 'EMBEDDING_AUTH_ERROR'
  | 'EMBEDDING_MODEL_ERROR'
  | 'EMBEDDING_RATE_LIMITED'
  | 'EMBEDDING_INVALID_VECTOR'
  | 'EMBEDDING_PROVIDER_ERROR';

export class EmbeddingProviderError extends Error {
  public readonly code: EmbeddingErrorCode;
  public readonly retryable: boolean;
  public readonly statusCode?: number;

  constructor(
    code: EmbeddingErrorCode,
    message: string,
    options?: { retryable?: boolean; statusCode?: number; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'EmbeddingProviderError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.statusCode = options?.statusCode;
  }
}

export interface GeminiEmbeddingOptions {
  apiKey: string;
  model: string;
  dimensions: number;
  batchSize?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  /** Optional injectable client for unit testing without hitting Gemini */
  client?: GeminiEmbedClientLike;
  sleep?: (ms: number) => Promise<void>;
}

export interface GeminiEmbedClientLike {
  models: {
    embedContent(params: {
      model: string;
      contents: string | string[];
      config: {
        outputDimensionality: number;
        taskType: EmbeddingTaskType;
      };
    }): Promise<{
      embeddings?: Array<{ values?: number[] }>;
    }>;
  };
}

export function validateEmbeddingVector(vector: unknown, expectedDimensions: number): number[] {
  if (!Array.isArray(vector)) {
    throw new EmbeddingProviderError(
      'EMBEDDING_INVALID_VECTOR',
      'Embedding provider returned a non-array vector.',
    );
  }
  if (vector.length !== expectedDimensions) {
    throw new EmbeddingProviderError(
      'EMBEDDING_INVALID_VECTOR',
      `Embedding dimension mismatch: expected ${expectedDimensions}, received ${vector.length}.`,
    );
  }
  for (let i = 0; i < vector.length; i++) {
    const val = vector[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new EmbeddingProviderError(
        'EMBEDDING_INVALID_VECTOR',
        `Embedding vector contains invalid non-finite numeric value at index ${i}.`,
      );
    }
  }
  return vector as number[];
}

export function classifyGeminiError(err: unknown): EmbeddingProviderError {
  if (err instanceof EmbeddingProviderError) {
    return err;
  }

  const rawMessage = err instanceof Error ? err.message : String(err);
  const status = extractHttpStatus(err);

  if (status === 401 || status === 403 || /api[_\s-]?key|unauthorized|permission denied/i.test(rawMessage)) {
    return new EmbeddingProviderError(
      'EMBEDDING_AUTH_ERROR',
      'Gemini authentication failed. Verify GEMINI_API_KEY and API permissions.',
      { retryable: false, statusCode: status, cause: err },
    );
  }

  if (status === 404 || /model.*not found|unsupported model|is not found/i.test(rawMessage)) {
    return new EmbeddingProviderError(
      'EMBEDDING_MODEL_ERROR',
      `Configured Gemini model is unavailable: ${rawMessage}`,
      { retryable: false, statusCode: status, cause: err },
    );
  }

  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(rawMessage)) {
    return new EmbeddingProviderError(
      'EMBEDDING_RATE_LIMITED',
      'Gemini embedding rate limit exceeded. Will retry with backoff.',
      { retryable: true, statusCode: 429, cause: err },
    );
  }

  if (status !== undefined && status >= 500 && status <= 599) {
    return new EmbeddingProviderError(
      'EMBEDDING_PROVIDER_ERROR',
      `Gemini embedding service returned transient error (${status}).`,
      { retryable: true, statusCode: status, cause: err },
    );
  }

  if (/timeout|econnreset|enotfound|fetch failed|network/i.test(rawMessage)) {
    return new EmbeddingProviderError(
      'EMBEDDING_PROVIDER_ERROR',
      'Transient network error while calling Gemini embedding API.',
      { retryable: true, cause: err },
    );
  }

  return new EmbeddingProviderError(
    'EMBEDDING_PROVIDER_ERROR',
    `Gemini embedding request failed: ${rawMessage}`,
    { retryable: false, statusCode: status, cause: err },
  );
}

function extractHttpStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  if ('status' in err && typeof (err as { status?: unknown }).status === 'number') {
    return (err as { status: number }).status;
  }
  if ('statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number') {
    return (err as { statusCode: number }).statusCode;
  }
  return undefined;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  public readonly model: string;
  public readonly dimensions: number;
  private readonly client: GeminiEmbedClientLike;
  private readonly batchSize: number;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: GeminiEmbeddingOptions) {
    if (!options.client && (!options.apiKey || options.apiKey.trim().length === 0)) {
      throw new EmbeddingProviderError(
        'EMBEDDING_AUTH_ERROR',
        'GEMINI_API_KEY is required to call the Gemini embedding API.',
      );
    }
    this.model = options.model;
    this.dimensions = options.dimensions;
    this.batchSize = Math.max(1, Math.min(options.batchSize ?? 16, 100));
    this.maxRetries = Math.max(0, options.maxRetries ?? 3);
    this.baseRetryDelayMs = Math.max(50, options.baseRetryDelayMs ?? 1000);
    this.sleep = options.sleep ?? defaultSleep;
    this.client =
      options.client ??
      (new GoogleGenAI({ apiKey: options.apiKey }) as unknown as GeminiEmbedClientLike);
  }

  public async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];

    for (let i = 0; i < texts.length; i += this.batchSize) {
      const batch = texts.slice(i, i + this.batchSize);
      for (const text of batch) {
        const vector = await this.embedSingleWithRetry(text, 'RETRIEVAL_DOCUMENT');
        results.push(vector);
      }
    }

    return results;
  }

  public async embedQuery(text: string): Promise<number[]> {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      throw new EmbeddingProviderError(
        'EMBEDDING_PROVIDER_ERROR',
        'Search query text must not be empty.',
      );
    }
    return this.embedSingleWithRetry(trimmed, 'RETRIEVAL_QUERY');
  }

  private async embedSingleWithRetry(
    text: string,
    taskType: EmbeddingTaskType,
  ): Promise<number[]> {
    let lastError: EmbeddingProviderError | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await this.client.models.embedContent({
          model: this.model,
          contents: text,
          config: {
            outputDimensionality: this.dimensions,
            taskType,
          },
        });

        const embeddings = response.embeddings ?? [];
        if (embeddings.length !== 1) {
          throw new EmbeddingProviderError(
            'EMBEDDING_INVALID_VECTOR',
            `Expected 1 embedding(s), received ${embeddings.length}.`,
          );
        }

        return validateEmbeddingVector(embeddings[0]?.values, this.dimensions);
      } catch (err) {
        const classified = classifyGeminiError(err);
        lastError = classified;

        if (!classified.retryable || attempt >= this.maxRetries) {
          throw classified;
        }

        const delayMs = this.baseRetryDelayMs * Math.pow(2, attempt);
        await this.sleep(delayMs);
      }
    }

    throw lastError ?? new EmbeddingProviderError('EMBEDDING_PROVIDER_ERROR', 'Embedding failed.');
  }
}
