import {
  ErrorCode,
  type SearchResultItem,
  type SemanticSearchInput,
  type SemanticSearchResponse,
} from '@docutrace/shared';
import {
  EmbeddingProviderError,
  validateEmbeddingVector,
  type EmbeddingProvider,
} from '@docutrace/shared/intelligence';
import { ObjectId, type Db, type Filter } from 'mongodb';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import {
  getChunksCollection,
  getDocumentsCollection,
  type ChunkRecord,
} from '../database/collections.js';
import { AppError } from '../utils/errors.js';

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i]!;
    const bi = b[i]!;
    dot += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0 || !Number.isFinite(denom)) {
    return 0;
  }
  return dot / denom;
}

function isAtlasVectorSearchUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\$vectorSearch|index not found|unrecognized pipeline stage|not supported on this cluster|search index/i.test(
    msg,
  );
}

/**
 * Generates the recommended Atlas Vector Search index definition for documentation/ops.
 */
export function buildAtlasVectorIndexDefinition(
  dimensions: number,
  indexName: string,
): Record<string, unknown> {
  return {
    name: indexName,
    type: 'vectorSearch',
    definition: {
      fields: [
        {
          type: 'vector',
          path: 'embedding',
          numDimensions: dimensions,
          similarity: 'cosine',
        },
        {
          type: 'filter',
          path: 'ownerId',
        },
        {
          type: 'filter',
          path: 'documentId',
        },
      ],
    },
  };
}

export async function runSemanticSearch(params: {
  db: Db;
  env: Env;
  embeddingProvider: EmbeddingProvider | null;
  ownerId: string;
  input: SemanticSearchInput;
  signal?: AbortSignal;
  log?: Logger;
}): Promise<SemanticSearchResponse> {
  const { db, env, embeddingProvider, ownerId, input, signal, log } = params;

  if (signal?.aborted) {
    throw new AppError({
      statusCode: 499,
      code: ErrorCode.INTERNAL_ERROR,
      message: 'Search request was canceled by the client.',
    });
  }

  if (!embeddingProvider) {
    throw new AppError({
      statusCode: 503,
      code: ErrorCode.EMBEDDING_AUTH_ERROR,
      message: 'Semantic search is unavailable because GEMINI_API_KEY is not configured.',
    });
  }

  if (!ObjectId.isValid(ownerId)) {
    throw new AppError({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Invalid authenticated user ID.',
    });
  }
  const ownerObjectId = new ObjectId(ownerId);

  // Scope optional documentIds filter strictly to documents actually owned by this user.
  let allowedDocIds: ObjectId[] | null = null;
  if (input.documentIds && input.documentIds.length > 0) {
    const requestedIds = input.documentIds.map((id) => new ObjectId(id));
    const ownedDocs = await getDocumentsCollection(db)
      .find(
        { _id: { $in: requestedIds }, ownerId: ownerObjectId },
        { projection: { _id: 1, filename: 1 } },
      )
      .toArray();

    allowedDocIds = ownedDocs.map((d) => d._id);
    if (allowedDocIds.length === 0) {
      return {
        query: input.query,
        backend: env.VECTOR_SEARCH_MODE === 'local-dev'
          ? 'local_dev_cosine_fallback'
          : 'atlas_vector_search',
        results: [],
        topK: input.topK,
      };
    }
  }

  if (signal?.aborted) {
    throw new AppError({
      statusCode: 499,
      code: ErrorCode.INTERNAL_ERROR,
      message: 'Search request was canceled by the client.',
    });
  }

  let queryVector: number[];
  try {
    const rawVector = await embeddingProvider.embedQuery(input.query);
    queryVector = validateEmbeddingVector(rawVector, env.GEMINI_EMBEDDING_DIMENSIONS);
  } catch (err) {
    if (err instanceof EmbeddingProviderError) {
      const status =
        err.code === 'EMBEDDING_AUTH_ERROR' || err.code === 'EMBEDDING_MODEL_ERROR'
          ? 503
          : err.code === 'EMBEDDING_RATE_LIMITED'
            ? 429
            : 502;
      throw new AppError({
        statusCode: status,
        code: ErrorCode[err.code],
        message: err.message,
        cause: err,
      });
    }
    throw err;
  }

  if (signal?.aborted) {
    throw new AppError({
      statusCode: 499,
      code: ErrorCode.INTERNAL_ERROR,
      message: 'Search request was canceled by the client.',
    });
  }

  // Never allow local fallback in production.
  const canUseLocalFallback =
    env.NODE_ENV !== 'production' && env.VECTOR_SEARCH_MODE !== 'atlas';

  if (env.VECTOR_SEARCH_MODE !== 'local-dev') {
    try {
      const results = await executeAtlasVectorSearch({
        db,
        indexName: env.ATLAS_VECTOR_INDEX_NAME,
        ownerObjectId,
        allowedDocIds,
        queryVector,
        topK: input.topK,
      });
      return {
        query: input.query,
        backend: 'atlas_vector_search',
        results,
        topK: input.topK,
      };
    } catch (err) {
      if (!canUseLocalFallback || !isAtlasVectorSearchUnavailableError(err)) {
        log?.error({ err }, 'Atlas Vector Search query failed');
        throw new AppError({
          statusCode: 503,
          code: ErrorCode.VECTOR_SEARCH_UNAVAILABLE,
          message:
            'MongoDB Atlas Vector Search is unavailable. Ensure the vector search index is configured on Atlas.',
          cause: err,
        });
      }
      log?.warn(
        { mode: env.VECTOR_SEARCH_MODE },
        'Atlas Vector Search unavailable locally; using development-only cosine similarity fallback',
      );
    }
  }

  if (!canUseLocalFallback) {
    throw new AppError({
      statusCode: 503,
      code: ErrorCode.VECTOR_SEARCH_UNAVAILABLE,
      message: 'Local vector fallback is disabled in production.',
    });
  }

  const results = await executeLocalDevCosineSearch({
    db,
    ownerObjectId,
    allowedDocIds,
    queryVector,
    expectedDimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
    topK: input.topK,
  });

  return {
    query: input.query,
    backend: 'local_dev_cosine_fallback',
    results,
    topK: input.topK,
    warning:
      'Development-only local cosine similarity search is active because MongoDB Atlas Vector Search is not available in this environment.',
  };
}

async function executeAtlasVectorSearch(params: {
  db: Db;
  indexName: string;
  ownerObjectId: ObjectId;
  allowedDocIds: ObjectId[] | null;
  queryVector: number[];
  topK: number;
}): Promise<SearchResultItem[]> {
  const filterClause: Record<string, unknown> = {
    ownerId: params.ownerObjectId,
  };
  if (params.allowedDocIds) {
    filterClause.documentId = { $in: params.allowedDocIds };
  }

  const numCandidates = Math.max(params.topK * 10, 50);

  const pipeline = [
    {
      $vectorSearch: {
        index: params.indexName,
        path: 'embedding',
        queryVector: params.queryVector,
        numCandidates,
        limit: params.topK,
        filter: filterClause,
      },
    },
    {
      $lookup: {
        from: 'documents',
        localField: 'documentId',
        foreignField: '_id',
        as: 'doc',
      },
    },
    { $unwind: '$doc' },
    {
      $match: {
        'doc.ownerId': params.ownerObjectId,
      },
    },
    {
      $project: {
        _id: 1,
        documentId: 1,
        chunkIndex: 1,
        pageNumber: 1,
        text: 1,
        embeddingModel: 1,
        embeddingDimensions: 1,
        filename: '$doc.filename',
        score: { $meta: 'vectorSearchScore' },
      },
    },
  ];

  const rows = await getChunksCollection(params.db).aggregate(pipeline).toArray();

  return rows.map((row) => ({
    chunkId: (row._id as ObjectId).toHexString(),
    documentId: (row.documentId as ObjectId).toHexString(),
    filename: String(row.filename ?? 'document.pdf'),
    chunkIndex: Number(row.chunkIndex),
    pageNumber: Number(row.pageNumber),
    text: String(row.text),
    score: Number(row.score ?? 0),
    embeddingModel: String(row.embeddingModel),
    embeddingDimensions: Number(row.embeddingDimensions),
  }));
}

async function executeLocalDevCosineSearch(params: {
  db: Db;
  ownerObjectId: ObjectId;
  allowedDocIds: ObjectId[] | null;
  queryVector: number[];
  expectedDimensions: number;
  topK: number;
}): Promise<SearchResultItem[]> {
  const filter: Filter<ChunkRecord> = {
    ownerId: params.ownerObjectId,
    embeddingDimensions: params.expectedDimensions,
  };
  if (params.allowedDocIds) {
    filter.documentId = { $in: params.allowedDocIds };
  }

  const [chunks, docs] = await Promise.all([
    getChunksCollection(params.db).find(filter).toArray(),
    getDocumentsCollection(params.db)
      .find(
        {
          ownerId: params.ownerObjectId,
          ...(params.allowedDocIds ? { _id: { $in: params.allowedDocIds } } : {}),
        },
        { projection: { _id: 1, filename: 1 } },
      )
      .toArray(),
  ]);

  const filenameById = new Map<string, string>();
  for (const doc of docs) {
    filenameById.set(doc._id.toHexString(), doc.filename);
  }

  const scored = chunks
    .filter(
      (chunk) =>
        filenameById.has(chunk.documentId.toHexString()) &&
        Array.isArray(chunk.embedding) &&
        chunk.embedding.length === params.expectedDimensions,
    )
    .map((chunk) => ({
      chunkId: chunk._id.toHexString(),
      documentId: chunk.documentId.toHexString(),
      filename: filenameById.get(chunk.documentId.toHexString()) ?? 'document.pdf',
      chunkIndex: chunk.chunkIndex,
      pageNumber: chunk.pageNumber,
      text: chunk.text,
      score: Math.round(cosineSimilarity(params.queryVector, chunk.embedding) * 10000) / 10000,
      embeddingModel: chunk.embeddingModel,
      embeddingDimensions: chunk.embeddingDimensions,
    }))
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, params.topK);
}
