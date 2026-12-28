import {
  ErrorCode,
  type Citation,
  type RagAnswerResponse,
  type RagAnswerSourcesResponse,
  type RagQueryInput,
  type RagSseEvent,
  type SearchBackend,
} from '@docutrace/shared';
import {
  buildRagContext,
  buildRagUserPrompt,
  detectInsufficientEvidence,
  GenerationProviderError,
  RAG_SYSTEM_INSTRUCTION,
  validateCitations,
  type BuiltRagContext,
  type EmbeddingProvider,
  type GenerationProvider,
} from '@docutrace/shared/intelligence';
import { ObjectId, type Db } from 'mongodb';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import { getRagAnswersCollection } from '../database/collections.js';
import { AppError } from '../utils/errors.js';
import { runSemanticSearch } from './search.service.js';

const RAG_ANSWER_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const NO_EVIDENCE_ANSWER =
  'I could not find sufficient evidence in your uploaded documents to answer this question. Try uploading relevant PDFs or rephrasing your question.';

function mapGenerationError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }
  if (err instanceof GenerationProviderError) {
    const status =
      err.code === 'GENERATION_RATE_LIMITED'
        ? 429
        : err.code === 'GENERATION_TIMEOUT'
          ? 504
          : err.code === 'GENERATION_AUTH_ERROR' || err.code === 'GENERATION_MODEL_ERROR'
            ? 503
            : 502;
    return new AppError({
      statusCode: status,
      code: ErrorCode[err.code],
      message: err.message,
      cause: err,
    });
  }
  return new AppError({
    statusCode: 502,
    code: ErrorCode.GENERATION_PROVIDER_ERROR,
    message: 'Unable to generate an answer right now. Please try again.',
    cause: err,
  });
}

async function persistRagAnswerSources(params: {
  db: Db;
  answerId: ObjectId;
  ownerId: string;
  question: string;
  citations: Citation[];
  retrievedCount: number;
  backend: SearchBackend;
  createdAt: Date;
}): Promise<void> {
  await getRagAnswersCollection(params.db).insertOne({
    _id: params.answerId,
    ownerId: new ObjectId(params.ownerId),
    question: params.question,
    citations: params.citations,
    retrievedCount: params.retrievedCount,
    backend: params.backend,
    createdAt: params.createdAt,
    expiresAt: new Date(params.createdAt.getTime() + RAG_ANSWER_TTL_MS),
  });
}

/**
 * Shared finalization helper so non-streaming and streaming RAG paths apply
 * identical citation validation, insufficient-evidence detection, persistence,
 * and final response construction.
 */
async function finalizeAndPersistRagAnswer(params: {
  db: Db;
  answerId: ObjectId;
  ownerId: string;
  question: string;
  rawAnswer: string;
  context: BuiltRagContext;
  backend: SearchBackend;
  warning?: string;
  createdAt: Date;
  log?: Logger;
}): Promise<RagAnswerResponse> {
  const { db, answerId, ownerId, question, rawAnswer, context, backend, warning, createdAt, log } =
    params;

  let finalAnswer: string;
  let citations: Citation[];
  let insufficientEvidence: boolean;

  if (context.sources.length === 0) {
    finalAnswer = NO_EVIDENCE_ANSWER;
    citations = [];
    insufficientEvidence = true;
  } else {
    const allowedDocIds = new Set(context.sources.map((s) => s.documentId));
    const validated = validateCitations(rawAnswer, context.sources, {
      allowedOwnerDocumentIds: allowedDocIds,
    });

    if (validated.rejectedMarkers.length > 0) {
      log?.warn(
        { rejectedCount: validated.rejectedMarkers.length },
        'Rejected invalid citation markers produced by generation model',
      );
    }

    finalAnswer = validated.sanitizedAnswer || NO_EVIDENCE_ANSWER;
    citations = validated.citations;
    insufficientEvidence = detectInsufficientEvidence(finalAnswer, citations);
  }

  await persistRagAnswerSources({
    db,
    answerId,
    ownerId,
    question,
    citations,
    retrievedCount: context.sources.length,
    backend,
    createdAt,
  });

  log?.info(
    {
      answerId: answerId.toHexString(),
      backend,
      retrievedCount: context.sources.length,
      citationCount: citations.length,
      insufficientEvidence,
    },
    'RAG answer finalized',
  );

  return {
    answerId: answerId.toHexString(),
    question,
    answer: finalAnswer,
    insufficientEvidence,
    citations,
    retrievedCount: context.sources.length,
    backend,
    ...(warning ? { warning } : {}),
    createdAt: createdAt.toISOString(),
  };
}

export async function getRagAnswerSources(params: {
  db: Db;
  ownerId: string;
  answerId: string;
}): Promise<RagAnswerSourcesResponse> {
  if (!ObjectId.isValid(params.ownerId) || !ObjectId.isValid(params.answerId)) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Enter a valid answer identifier.',
    });
  }

  const record = await getRagAnswersCollection(params.db).findOne({
    _id: new ObjectId(params.answerId),
    ownerId: new ObjectId(params.ownerId),
  });

  if (!record) {
    throw new AppError({
      statusCode: 404,
      code: ErrorCode.ANSWER_NOT_FOUND,
      message: 'Answer sources not found or expired.',
    });
  }

  return {
    answerId: record._id.toHexString(),
    question: record.question,
    citations: record.citations,
    retrievedCount: record.retrievedCount,
    backend: record.backend,
    createdAt: record.createdAt.toISOString(),
  };
}

export async function answerRagQuestion(params: {
  db: Db;
  env: Env;
  embeddingProvider: EmbeddingProvider | null;
  generationProvider: GenerationProvider | null;
  ownerId: string;
  input: RagQueryInput;
  signal?: AbortSignal;
  log?: Logger;
}): Promise<RagAnswerResponse> {
  const { db, env, embeddingProvider, generationProvider, ownerId, input, signal, log } = params;

  if (!generationProvider) {
    throw new AppError({
      statusCode: 503,
      code: ErrorCode.GENERATION_AUTH_ERROR,
      message: 'Answer generation is unavailable because GEMINI_API_KEY is not configured.',
    });
  }

  const searchRes = await runSemanticSearch({
    db,
    env,
    embeddingProvider,
    ownerId,
    input: {
      query: input.question,
      documentIds: input.documentIds,
      topK: input.topK,
    },
    signal,
    log,
  });

  const context = buildRagContext(searchRes.results, {
    minScore: input.minScore,
  });

  const answerId = new ObjectId();
  const createdAt = new Date();

  let rawAnswer = '';
  if (context.sources.length > 0) {
    const userPrompt = buildRagUserPrompt(input.question, context);
    try {
      rawAnswer = await generationProvider.generate({
        systemInstruction: RAG_SYSTEM_INSTRUCTION,
        prompt: userPrompt,
        signal,
      });
    } catch (err) {
      throw mapGenerationError(err);
    }
  }

  return finalizeAndPersistRagAnswer({
    db,
    answerId,
    ownerId,
    question: input.question,
    rawAnswer,
    context,
    backend: searchRes.backend,
    warning: searchRes.warning,
    createdAt,
    log,
  });
}

export async function streamRagAnswer(params: {
  db: Db;
  env: Env;
  embeddingProvider: EmbeddingProvider | null;
  generationProvider: GenerationProvider | null;
  ownerId: string;
  input: RagQueryInput;
  signal: AbortSignal;
  emit: (event: RagSseEvent) => boolean | Promise<boolean>;
  log?: Logger;
}): Promise<void> {
  const {
    db,
    env,
    embeddingProvider,
    generationProvider,
    ownerId,
    input,
    signal,
    emit,
    log,
  } = params;

  if (!generationProvider) {
    await emit({
      event: 'error',
      data: {
        code: ErrorCode.GENERATION_AUTH_ERROR,
        message: 'Answer generation is unavailable because GEMINI_API_KEY is not configured.',
      },
    });
    return;
  }

  let searchRes;
  try {
    searchRes = await runSemanticSearch({
      db,
      env,
      embeddingProvider,
      ownerId,
      input: {
        query: input.question,
        documentIds: input.documentIds,
        topK: input.topK,
      },
      signal,
      log,
    });
  } catch (err) {
    if (signal.aborted) {
      return;
    }
    const appErr =
      err instanceof AppError
        ? err
        : new AppError({
            statusCode: 500,
            code: ErrorCode.INTERNAL_ERROR,
            message: 'Unable to retrieve document context right now.',
            cause: err,
          });
    await emit({
      event: 'error',
      data: { code: appErr.code, message: appErr.message },
    });
    return;
  }

  if (signal.aborted) {
    return;
  }

  const context = buildRagContext(searchRes.results, {
    minScore: input.minScore,
  });

  const answerId = new ObjectId();
  const createdAt = new Date();

  const started = await emit({
    event: 'start',
    data: {
      answerId: answerId.toHexString(),
      question: input.question,
      backend: searchRes.backend,
      retrievedCount: context.sources.length,
      ...(searchRes.warning ? { warning: searchRes.warning } : {}),
    },
  });
  if (!started || signal.aborted) {
    return;
  }

  let accumulated = '';
  if (context.sources.length > 0) {
    const userPrompt = buildRagUserPrompt(input.question, context);
    try {
      for await (const delta of generationProvider.generateStream({
        systemInstruction: RAG_SYSTEM_INSTRUCTION,
        prompt: userPrompt,
        signal,
      })) {
        if (signal.aborted) {
          return;
        }
        accumulated += delta;
        if (!(await emit({ event: 'delta', data: { text: delta } }))) {
          return;
        }
      }
    } catch (err) {
      if (signal.aborted) {
        return;
      }
      const appErr = mapGenerationError(err);
      await emit({
        event: 'error',
        data: {
          code: appErr.code,
          message: appErr.message,
        },
      });
      return;
    }
  } else {
    if (!(await emit({ event: 'delta', data: { text: NO_EVIDENCE_ANSWER } }))) {
      return;
    }
  }

  if (signal.aborted) {
    return;
  }

  const finalResponse = await finalizeAndPersistRagAnswer({
    db,
    answerId,
    ownerId,
    question: input.question,
    rawAnswer: accumulated,
    context,
    backend: searchRes.backend,
    warning: searchRes.warning,
    createdAt,
    log,
  });

  if (signal.aborted) {
    return;
  }

  if (
    !(await emit({
      event: 'citations',
      data: {
        citations: finalResponse.citations,
        insufficientEvidence: finalResponse.insufficientEvidence,
      },
    }))
  ) {
    return;
  }

  await emit({
    event: 'done',
    data: finalResponse,
  });
}
