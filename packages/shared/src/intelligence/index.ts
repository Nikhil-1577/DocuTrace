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

export { probeGenerationModel } from './generation.js';
export type { GenerationConnectivityResult } from './generation.js';
