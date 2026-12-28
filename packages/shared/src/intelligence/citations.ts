import type { Citation } from '../types/index.js';
import type { ContextSource } from './context.js';

export interface ValidatedCitationsResult {
  citations: Citation[];
  rejectedMarkers: string[];
  sanitizedAnswer: string;
}

const MAX_EXCERPT_CHARS = 240;

function makeExcerpt(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= MAX_EXCERPT_CHARS) {
    return normalized;
  }
  return `${normalized.slice(0, MAX_EXCERPT_CHARS - 1).trimEnd()}…`;
}

const INSUFFICIENT_EVIDENCE_PATTERNS = [
  /do(?:es)? not contain (?:enough |sufficient )?(?:information|evidence)/i,
  /do(?:es)? not provide (?:enough |sufficient )?(?:information|evidence)/i,
  /insufficient (?:information|evidence|context)/i,
  /cannot (?:be )?answer(?:ed)? (?:from|based on|using) (?:the )?(?:provided|available|uploaded)/i,
  /unable to find (?:any )?(?:relevant )?(?:information|evidence)/i,
  /not mentioned in the (?:provided|uploaded) (?:documents|excerpts|sources)/i,
];

export function detectInsufficientEvidence(answer: string, citations: Citation[]): boolean {
  const trimmed = answer.trim();
  if (!trimmed) return true;
  if (INSUFFICIENT_EVIDENCE_PATTERNS.some((re) => re.test(trimmed))) {
    return true;
  }
  return false;
}

/**
 * Extracts bracketed citation markers like `[1]`, `[2]`, or `[1, 2]` (and optional immediately
 * following page annotations like `[1] (page 4)` or `[1] (p. 4)`) and validates them strictly
 * against the server-owned retrieved `ContextSource[]`.
 *
 * Rules:
 * - Every `[n]` marker must map to an existing allowed `ContextSource.index`.
 * - An attached `(page N)` / `(p. N)` annotation is accepted ONLY if `N` matches the actual
 *   `pageNumber` of one of the immediately preceding valid cited sources (never just any page
 *   across unrelated documents).
 * - Standalone/ambiguous `(page N)` / `(p. N)` references not attached to a valid citation
 *   marker are rejected and stripped.
 * - Valid `Citation` objects are built exclusively from server-side retrieval metadata.
 *
 * IMPORTANT LIMITATION: Structural marker/page validation confirms traceability to real
 * retrieved chunks, NOT semantic factual entailment (it cannot prove a claim is true).
 */
export function validateCitations(
  answerText: string,
  sources: ContextSource[],
  options?: { allowedOwnerDocumentIds?: Set<string> },
): ValidatedCitationsResult {
  const sourceByIndex = new Map<number, ContextSource>();
  for (const src of sources) {
    if (
      options?.allowedOwnerDocumentIds &&
      !options.allowedOwnerDocumentIds.has(src.documentId)
    ) {
      continue;
    }
    sourceByIndex.set(src.index, src);
  }

  const validIndices = new Set<number>();
  const rejectedMarkers: string[] = [];

  // Pass 1: Validate bracketed citation markers with optional immediately-attached (page N) / (p. N).
  const markerValidated = answerText.replace(
    /\[(\d+(?:\s*,\s*\d+)*)\](?:\s*(\((?:p\.|page)\s*(\d+)\)))?/gi,
    (_fullMatch, group: string, pageToken: string | undefined, pageStr: string | undefined) => {
      const nums = group
        .split(',')
        .map((part) => Number(part.trim()))
        .filter((n) => Number.isInteger(n));

      const kept: number[] = [];
      for (const n of nums) {
        if (sourceByIndex.has(n)) {
          validIndices.add(n);
          kept.push(n);
        } else {
          rejectedMarkers.push(`[${n}]`);
        }
      }

      if (kept.length === 0) {
        if (pageToken) {
          rejectedMarkers.push(pageToken);
        }
        return '';
      }

      const markerOut = `[${kept.join(', ')}]`;
      if (!pageToken) {
        return markerOut;
      }

      const claimedPage = Number(pageStr);
      const matchesCitedSourcePage = kept.some(
        (idx) => sourceByIndex.get(idx)?.pageNumber === claimedPage,
      );

      if (matchesCitedSourcePage) {
        return `${markerOut} ${pageToken}`;
      }

      rejectedMarkers.push(pageToken);
      return markerOut;
    },
  );

  // Pass 2: Reject any remaining standalone/ambiguous (page N) / (p. N) references not bound to a valid marker.
  // Use a placeholder guard so already-validated attached page tokens are preserved intact.
  const preservedTokens: string[] = [];
  const withPlaceholders = markerValidated.replace(
    /(\[\d+(?:\s*,\s*\d+)*\])\s+(\((?:p\.|page)\s*\d+\))/gi,
    (_m, marker: string, pageTok: string) => {
      const id = preservedTokens.length;
      preservedTokens.push(`${marker} ${pageTok}`);
      return `\u0000DOCUTRACE_CITE_${id}\u0000`;
    },
  );

  const withoutStandalonePages = withPlaceholders.replace(
    /\((?:p\.|page)\s*\d+\)/gi,
    (fullMatch) => {
      rejectedMarkers.push(fullMatch);
      return '';
    },
  );

  const restored = withoutStandalonePages.replace(
    /\u0000DOCUTRACE_CITE_(\d+)\u0000/g,
    (_m, idStr: string) => preservedTokens[Number(idStr)] ?? '',
  );

  const cleanedAnswer = restored
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([.,;:!?])/g, '$1')
    .trim();

  const citations: Citation[] = Array.from(validIndices)
    .sort((a, b) => a - b)
    .map((idx) => {
      const src = sourceByIndex.get(idx)!;
      return {
        index: src.index,
        documentId: src.documentId,
        filename: src.filename,
        pageNumber: src.pageNumber,
        chunkId: src.chunkId,
        chunkIndex: src.chunkIndex,
        excerpt: makeExcerpt(src.text),
        score: src.score,
      };
    });

  return {
    citations,
    rejectedMarkers,
    sanitizedAnswer: cleanedAnswer,
  };
}
