import { GoogleGenAI } from '@google/genai';

export interface GenerationConnectivityResult {
  ok: true;
  model: string;
  sampleOutput: string;
}

export type GenerationErrorCode =
  | 'GENERATION_AUTH_ERROR'
  | 'GENERATION_MODEL_ERROR'
  | 'GENERATION_RATE_LIMITED'
  | 'GENERATION_TIMEOUT'
  | 'GENERATION_PROVIDER_ERROR';

export class GenerationProviderError extends Error {
  public readonly code: GenerationErrorCode;
  public readonly retryable: boolean;
  public readonly statusCode?: number;

  constructor(
    code: GenerationErrorCode,
    message: string,
    options?: { retryable?: boolean; statusCode?: number; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'GenerationProviderError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.statusCode = options?.statusCode;
  }
}

export interface GenerateTextParams {
  systemInstruction: string;
  prompt: string;
  signal?: AbortSignal;
}

export interface GenerationProvider {
  readonly model: string;
  generate(params: GenerateTextParams): Promise<string>;
  generateStream(params: GenerateTextParams): AsyncIterable<string>;
}

export interface GeminiGenerationStreamEvent {
  event_type: string;
  delta?: {
    type?: string;
    text?: string;
  };
  error?: {
    message?: string;
  };
}

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export interface GeminiGenerationClientLike {
  interactions: {
    create(
      params: {
        model: string;
        input: string;
        system_instruction?: string;
        stream?: boolean;
        generation_config?: {
          thinking_level?: GeminiThinkingLevel;
        };
      },
      options?: { signal?: AbortSignal },
    ): Promise<
      | { output_text?: string; outputs?: Array<{ text?: string }> }
      | AsyncIterable<GeminiGenerationStreamEvent>
    >;
  };
}

export interface GeminiGenerationOptions {
  apiKey: string;
  model: string;
  thinkingLevel?: GeminiThinkingLevel;
  timeoutMs?: number;
  client?: GeminiGenerationClientLike;
}

function extractStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  if ('status' in err && typeof (err as { status?: unknown }).status === 'number') {
    return (err as { status: number }).status;
  }
  if ('statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number') {
    return (err as { statusCode: number }).statusCode;
  }
  return undefined;
}

export function classifyGenerationError(err: unknown): GenerationProviderError {
  if (err instanceof GenerationProviderError) {
    return err;
  }

  const rawMessage = err instanceof Error ? err.message : String(err);
  const status = extractStatus(err);

  if (
    (err instanceof Error && err.name === 'AbortError') ||
    /abort|timeout|timed out|deadline/i.test(rawMessage)
  ) {
    return new GenerationProviderError(
      'GENERATION_TIMEOUT',
      'The answer generation request timed out. Please try again.',
      { retryable: true, statusCode: 504, cause: err },
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    /api[_\s-]?key|unauthorized|permission denied/i.test(rawMessage)
  ) {
    return new GenerationProviderError(
      'GENERATION_AUTH_ERROR',
      'Answer generation authentication failed. Check server configuration.',
      { retryable: false, statusCode: status ?? 503, cause: err },
    );
  }

  if (
    status === 404 ||
    /model.*not found|unsupported model|is not found/i.test(rawMessage)
  ) {
    return new GenerationProviderError(
      'GENERATION_MODEL_ERROR',
      'Configured answer generation model is currently unavailable.',
      { retryable: false, statusCode: status ?? 503, cause: err },
    );
  }

  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(rawMessage)) {
    return new GenerationProviderError(
      'GENERATION_RATE_LIMITED',
      'Answer generation rate limit reached. Please wait a moment and retry.',
      { retryable: true, statusCode: 429, cause: err },
    );
  }

  if (status !== undefined && status >= 500 && status <= 599) {
    return new GenerationProviderError(
      'GENERATION_PROVIDER_ERROR',
      'The AI generation service is temporarily unavailable.',
      { retryable: true, statusCode: status, cause: err },
    );
  }

  return new GenerationProviderError(
    'GENERATION_PROVIDER_ERROR',
    'Unable to generate an answer right now. Please try again.',
    { retryable: false, statusCode: status ?? 502, cause: err },
  );
}

/**
 * Gemini Interactions API implementation of `GenerationProvider`.
 * Supports both non-streaming and SSE streaming (`stream: true` -> `step.delta` text events).
 */
export class GeminiGenerationProvider implements GenerationProvider {
  public readonly model: string;
  private readonly client: GeminiGenerationClientLike;
  private readonly thinkingLevel: GeminiThinkingLevel;
  private readonly timeoutMs: number;

  constructor(options: GeminiGenerationOptions) {
    if (!options.client && (!options.apiKey || options.apiKey.trim().length === 0)) {
      throw new GenerationProviderError(
        'GENERATION_AUTH_ERROR',
        'GEMINI_API_KEY is required for answer generation.',
      );
    }
    this.model = options.model;
    this.thinkingLevel = options.thinkingLevel ?? 'minimal';
    this.timeoutMs = options.timeoutMs ?? 90_000;
    this.client =
      options.client ??
      (new GoogleGenAI({ apiKey: options.apiKey }) as unknown as GeminiGenerationClientLike);
  }

  public async generate(params: GenerateTextParams): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();

    const onExternalAbort = () => controller.abort();
    params.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = (await this.client.interactions.create(
        {
          model: this.model,
          input: params.prompt,
          system_instruction: params.systemInstruction,
          stream: false,
          generation_config: {
            thinking_level: this.thinkingLevel,
          },
        },
        { signal: controller.signal },
      )) as { output_text?: string; outputs?: Array<{ text?: string }> };

      if (!response || typeof response !== 'object') {
        throw new GenerationProviderError(
          'GENERATION_PROVIDER_ERROR',
          'Received an invalid response from the AI generation service.',
        );
      }

      const text =
        typeof response.output_text === 'string'
          ? response.output_text
          : Array.isArray(response.outputs)
            ? response.outputs.map((o) => o?.text ?? '').join('')
            : null;

      if (text === null) {
        throw new GenerationProviderError(
          'GENERATION_PROVIDER_ERROR',
          'Received a malformed response from the AI generation service.',
        );
      }

      return text.trim();
    } catch (err) {
      throw classifyGenerationError(err);
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  public async *generateStream(params: GenerateTextParams): AsyncIterable<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();

    const onExternalAbort = () => controller.abort();
    params.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const stream = (await this.client.interactions.create(
        {
          model: this.model,
          input: params.prompt,
          system_instruction: params.systemInstruction,
          stream: true,
          generation_config: {
            thinking_level: this.thinkingLevel,
          },
        },
        { signal: controller.signal },
      )) as AsyncIterable<GeminiGenerationStreamEvent>;

      if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') {
        throw new GenerationProviderError(
          'GENERATION_PROVIDER_ERROR',
          'Received a malformed stream from the AI generation service.',
        );
      }

      for await (const event of stream) {
        if (controller.signal.aborted) {
          break;
        }
        if (event.event_type === 'error') {
          throw new GenerationProviderError(
            'GENERATION_PROVIDER_ERROR',
            'An error occurred while generating the answer stream.',
          );
        }
        if (
          event.event_type === 'step.delta' &&
          event.delta?.type === 'text' &&
          typeof event.delta.text === 'string' &&
          event.delta.text.length > 0
        ) {
          yield event.delta.text;
        }
      }
    } catch (err) {
      if (params.signal?.aborted) {
        return;
      }
      throw classifyGenerationError(err);
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Minimal Phase 3 Gemini Interactions API wrapper for `gemini-4-hydrogen`.
 * Preserved for backward compatibility with Phase 3 connectivity tests.
 */
export async function probeGenerationModel(params: {
  apiKey: string;
  model: string;
}): Promise<GenerationConnectivityResult> {
  if (!params.apiKey || params.apiKey.trim().length === 0) {
    throw new Error('GEMINI_API_KEY is required to probe the generation model.');
  }

  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const interaction = await ai.interactions.create({
    model: params.model,
    input: 'Reply with the single word: OK',
  });

  const response = interaction as {
    output_text?: string;
    outputs?: Array<{ text?: string }>;
  };
  const text =
    typeof response.output_text === 'string'
      ? response.output_text
      : response.outputs?.map((o) => o.text ?? '').join('').trim() ?? '';

  return {
    ok: true,
    model: params.model,
    sampleOutput: text.trim(),
  };
}
