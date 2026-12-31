export {
  extractPdfPages,
  normalizeExtractedText,
  PdfExtractionError,
} from './pdf-extractor.js';
export type {
  ExtractedPdfPage,
  PdfExtractionOptions,
  PdfExtractionResult,
} from './pdf-extractor.js';

export { chunkPages, estimateTokenCount } from './chunker.js';
export type { ChunkingConfig, TextChunk } from './chunker.js';

export {
  GeminiEmbeddingProvider,
  EmbeddingProviderError,
  validateEmbeddingVector,
  classifyGeminiError,
} from './embeddings.js';
export type {
  EmbeddingProvider,
  EmbeddingErrorCode,
  EmbeddingTaskType,
  GeminiEmbeddingOptions,
  GeminiEmbedClientLike,
} from './embeddings.js';

export {
  GeminiGenerationProvider,
  GenerationProviderError,
  classifyGenerationError,
  probeGenerationModel,
} from './generation.js';
export type {
  GenerationProvider,
  GenerationErrorCode,
  GenerateTextParams,
  GeminiGenerationOptions,
  GeminiGenerationClientLike,
  GeminiGenerationStreamEvent,
  GeminiThinkingLevel,
  GenerationConnectivityResult,
} from './generation.js';

export {
  RAG_SYSTEM_INSTRUCTION,
  buildRagContext,
  buildRagUserPrompt,
  escapeXmlAttribute,
  sanitizeUntrustedPassage,
} from './context.js';
export type {
  ContextSource,
  BuiltRagContext,
  BuildRagContextOptions,
} from './context.js';

export {
  validateCitations,
  detectInsufficientEvidence,
} from './citations.js';
export type { ValidatedCitationsResult } from './citations.js';
