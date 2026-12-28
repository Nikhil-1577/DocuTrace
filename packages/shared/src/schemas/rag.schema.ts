import { z } from 'zod';
import { objectIdSchema } from './document.schema.js';
import { DEFAULT_SEARCH_TOP_K, MAX_SEARCH_TOP_K } from './search.schema.js';

export const MIN_RAG_QUESTION_LENGTH = 2;
export const MAX_RAG_QUESTION_LENGTH = 2000;
export const DEFAULT_RAG_CONTEXT_MAX_TOKENS = 6000;
export const DEFAULT_RAG_MIN_SCORE = 0.15;

export const ragQuerySchema = z.object({
  question: z
    .string({ error: 'Question is required.' })
    .trim()
    .min(MIN_RAG_QUESTION_LENGTH, `Enter at least ${MIN_RAG_QUESTION_LENGTH} characters.`)
    .max(
      MAX_RAG_QUESTION_LENGTH,
      `Question must be ${MAX_RAG_QUESTION_LENGTH} characters or fewer.`,
    ),
  documentIds: z
    .array(objectIdSchema)
    .max(50, 'You can filter by at most 50 documents per question.')
    .optional(),
  topK: z.coerce
    .number()
    .int()
    .min(1, 'topK must be at least 1.')
    .max(MAX_SEARCH_TOP_K, `topK must be ${MAX_SEARCH_TOP_K} or fewer.`)
    .default(DEFAULT_SEARCH_TOP_K),
  minScore: z.coerce
    .number()
    .min(0, 'minScore must be at least 0.')
    .max(1, 'minScore must be at most 1.')
    .default(DEFAULT_RAG_MIN_SCORE),
});

export type RagQueryInput = z.infer<typeof ragQuerySchema>;
