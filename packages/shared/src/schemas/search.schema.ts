import { z } from 'zod';
import { objectIdSchema } from './document.schema.js';

export const DEFAULT_GEMINI_GENERATION_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
export const DEFAULT_GEMINI_EMBEDDING_DIMENSIONS = 768;
export const DEFAULT_ATLAS_VECTOR_INDEX_NAME = 'chunks_embedding_idx';

export const DEFAULT_CHUNK_TARGET_TOKENS = 1000;
export const DEFAULT_CHUNK_MAX_TOKENS = 1500;
export const DEFAULT_CHUNK_OVERLAP_TOKENS = 150;

export const DEFAULT_SEARCH_TOP_K = 6;
export const MAX_SEARCH_TOP_K = 25;
export const MAX_SEARCH_QUERY_LENGTH = 1000;

export const VECTOR_SEARCH_MODES = ['auto', 'atlas', 'local-dev'] as const;
export type VectorSearchMode = (typeof VECTOR_SEARCH_MODES)[number];

export const SEARCH_BACKENDS = ['atlas_vector_search', 'local_dev_cosine_fallback'] as const;
export type SearchBackend = (typeof SEARCH_BACKENDS)[number];

export const listChunksQuerySchema = z.object({
  pageNumber: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListChunksQuery = z.infer<typeof listChunksQuerySchema>;

export const semanticSearchSchema = z.object({
  query: z
    .string({ error: 'Search query is required.' })
    .trim()
    .min(2, 'Enter at least 2 characters to search.')
    .max(MAX_SEARCH_QUERY_LENGTH, `Search query must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer.`),
  documentIds: z
    .array(objectIdSchema)
    .max(50, 'You can filter by at most 50 documents per search.')
    .optional(),
  topK: z.coerce
    .number()
    .int()
    .min(1, 'topK must be at least 1.')
    .max(MAX_SEARCH_TOP_K, `topK must be ${MAX_SEARCH_TOP_K} or fewer.`)
    .default(DEFAULT_SEARCH_TOP_K),
});

export type SemanticSearchInput = z.infer<typeof semanticSearchSchema>;
