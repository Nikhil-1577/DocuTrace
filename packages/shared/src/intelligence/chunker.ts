import {
  DEFAULT_CHUNK_MAX_TOKENS,
  DEFAULT_CHUNK_OVERLAP_TOKENS,
  DEFAULT_CHUNK_TARGET_TOKENS,
} from '../schemas/search.schema.js';
import type { ExtractedPdfPage } from './pdf-extractor.js';

export interface ChunkingConfig {
  targetTokens?: number;
  maxTokens?: number;
  overlapTokens?: number;
}

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number;
  text: string;
  tokenCount: number;
}

/**
 * Deterministic token estimator calibrated conservatively for Gemini tokenizers.
 * Counts word/punctuation units and enforces an upper bound of ~1 token per 3.5 chars
 * so chunks stay safely inside model token limits without requiring external WASM tokenizers.
 */
export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) return 0;
  const wordLike = trimmed.split(/\s+/).filter(Boolean).length;
  const charBased = Math.ceil(trimmed.length / 3.5);
  return Math.max(wordLike, charBased);
}

function splitIntoSentences(paragraph: string): string[] {
  const parts = paragraph
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [paragraph.trim()].filter(Boolean);
}

function splitLongSegmentByWords(segment: string, maxTokens: number): string[] {
  const words = segment.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const results: string[] = [];
  let current: string[] = [];

  for (const word of words) {
    // Handle an unusually long unbroken token (e.g., base64 or URL) safely
    if (estimateTokenCount(word) > maxTokens) {
      if (current.length > 0) {
        results.push(current.join(' '));
        current = [];
      }
      const approxChars = Math.max(16, Math.floor(maxTokens * 3));
      for (let i = 0; i < word.length; i += approxChars) {
        const slice = word.slice(i, i + approxChars).trim();
        if (slice) results.push(slice);
      }
      continue;
    }

    const candidate = current.length === 0 ? word : `${current.join(' ')} ${word}`;
    if (estimateTokenCount(candidate) > maxTokens && current.length > 0) {
      results.push(current.join(' '));
      current = [word];
    } else {
      current.push(word);
    }
  }

  if (current.length > 0) {
    results.push(current.join(' '));
  }

  return results;
}

function buildOverlapPrefix(previousText: string, overlapTokens: number): string {
  if (overlapTokens <= 0 || !previousText) return '';
  const words = previousText.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';

  const selected: string[] = [];
  for (let i = words.length - 1; i >= 0; i--) {
    const word = words[i]!;
    const candidate = [word, ...selected].join(' ');
    if (estimateTokenCount(candidate) > overlapTokens && selected.length > 0) {
      break;
    }
    selected.unshift(word);
  }
  return selected.join(' ');
}

function splitPageIntoUnits(pageText: string, maxTokens: number): string[] {
  const paragraphs = pageText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const paragraph of paragraphs) {
    if (estimateTokenCount(paragraph) <= maxTokens) {
      units.push(paragraph);
      continue;
    }

    // Paragraph exceeds maxTokens: split along sentence boundaries first
    const sentences = splitIntoSentences(paragraph);
    for (const sentence of sentences) {
      if (estimateTokenCount(sentence) <= maxTokens) {
        units.push(sentence);
      } else {
        units.push(...splitLongSegmentByWords(sentence, maxTokens));
      }
    }
  }

  return units;
}

/**
 * Deterministic page-preserving chunker.
 * - Never merges text from different pages so every chunk traces to one exact pageNumber.
 * - Prefers paragraph boundaries, then sentence boundaries, then word boundaries.
 * - Applies configurable token overlap within each page.
 * - Never emits empty chunks and strictly respects `maxTokens`.
 */
export function chunkPages(
  pages: ExtractedPdfPage[],
  config: ChunkingConfig = {},
): TextChunk[] {
  const targetTokens = config.targetTokens ?? DEFAULT_CHUNK_TARGET_TOKENS;
  const maxTokens = config.maxTokens ?? DEFAULT_CHUNK_MAX_TOKENS;
  const overlapTokens = config.overlapTokens ?? DEFAULT_CHUNK_OVERLAP_TOKENS;

  if (targetTokens <= 0 || maxTokens <= 0 || targetTokens > maxTokens) {
    throw new Error('Invalid chunking configuration: require 0 < targetTokens <= maxTokens.');
  }
  if (overlapTokens < 0 || overlapTokens >= targetTokens) {
    throw new Error('Invalid chunking configuration: require 0 <= overlapTokens < targetTokens.');
  }

  const chunks: TextChunk[] = [];
  let nextChunkIndex = 0;

  for (const page of pages) {
    const trimmedPage = page.text.trim();
    if (trimmedPage.length === 0) continue;

    const units = splitPageIntoUnits(trimmedPage, maxTokens);
    if (units.length === 0) continue;

    let currentParts: string[] = [];

    const flushCurrent = (): string => {
      const text = currentParts.join('\n\n').trim();
      currentParts = [];
      if (text.length === 0) return '';
      chunks.push({
        chunkIndex: nextChunkIndex++,
        pageNumber: page.pageNumber,
        text,
        tokenCount: estimateTokenCount(text),
      });
      return text;
    };

    for (const unit of units) {
      if (currentParts.length === 0) {
        currentParts.push(unit);
        continue;
      }

      const candidate = `${currentParts.join('\n\n')}\n\n${unit}`;
      const candidateTokens = estimateTokenCount(candidate);

      if (candidateTokens <= targetTokens) {
        currentParts.push(unit);
        continue;
      }

      // Allow slightly exceeding target up to maxTokens only if current buffer is still very small
      if (candidateTokens <= maxTokens && estimateTokenCount(currentParts.join('\n\n')) < Math.floor(targetTokens * 0.4)) {
        currentParts.push(unit);
        continue;
      }

      const flushed = flushCurrent();
      const overlap = buildOverlapPrefix(flushed, overlapTokens);
      if (overlap && estimateTokenCount(`${overlap}\n\n${unit}`) <= maxTokens) {
        currentParts = [overlap, unit];
      } else {
        currentParts = [unit];
      }
    }

    if (currentParts.length > 0) {
      flushCurrent();
    }
  }

  return chunks;
}
