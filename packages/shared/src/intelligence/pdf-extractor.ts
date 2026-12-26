import { extractText, getDocumentProxy } from 'unpdf';

export interface ExtractedPdfPage {
  pageNumber: number;
  text: string;
  charCount: number;
}

export interface PdfExtractionResult {
  pageCount: number;
  pages: ExtractedPdfPage[];
  nonEmptyPageCount: number;
  totalChars: number;
}

export interface PdfExtractionOptions {
  maxPages?: number;
  maxTotalChars?: number;
}

export class PdfExtractionError extends Error {
  public readonly code: 'NO_EXTRACTABLE_TEXT' | 'EXTRACTION_FAILED' | 'MALFORMED_PDF';
  public readonly retryable: boolean;

  constructor(
    code: 'NO_EXTRACTABLE_TEXT' | 'EXTRACTION_FAILED' | 'MALFORMED_PDF',
    message: string,
    options?: { retryable?: boolean; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'PdfExtractionError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
  }
}

const DEFAULT_MAX_PAGES = 500;
const DEFAULT_MAX_TOTAL_CHARS = 2_000_000;

/**
 * Normalizes extracted PDF text:
 * - Normalizes line endings to LF
 * - Removes null bytes and stray control characters
 * - Collapses horizontal whitespace within lines
 * - Preserves paragraph boundaries (double newlines) while removing excessive blank lines
 */
export function normalizeExtractedText(raw: string): string {
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // Collapse soft hyphens only when splitting lowercase words across line breaks
    .replace(/([a-z])-\n([a-z])/g, '$1$2');

  const lines = cleaned.split('\n').map((line) => line.replace(/[ \t\u00A0]+/g, ' ').trim());

  const paragraphs: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (line.length === 0) {
      if (current.length > 0) {
        paragraphs.push(current.join(' '));
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    paragraphs.push(current.join(' '));
  }

  return paragraphs.join('\n\n').trim();
}

/**
 * Extracts text page by page from a PDF buffer using `unpdf` (PDF.js wrapper).
 * Does NOT perform OCR on scanned PDFs; throws `NO_EXTRACTABLE_TEXT` if no text exists.
 */
export async function extractPdfPages(
  buffer: Buffer | Uint8Array,
  options: PdfExtractionOptions = {},
): Promise<PdfExtractionResult> {
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const maxTotalChars = options.maxTotalChars ?? DEFAULT_MAX_TOTAL_CHARS;

  if (!buffer || buffer.byteLength === 0) {
    throw new PdfExtractionError(
      'MALFORMED_PDF',
      'PDF buffer is empty and cannot be extracted.',
    );
  }

  const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice();

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  try {
    pdf = await getDocumentProxy(data);
    const totalPages = pdf.numPages;

    if (!Number.isInteger(totalPages) || totalPages <= 0) {
      throw new PdfExtractionError(
        'MALFORMED_PDF',
        'PDF document contains no valid pages.',
      );
    }

    if (totalPages > maxPages) {
      throw new PdfExtractionError(
        'EXTRACTION_FAILED',
        `PDF exceeds the maximum supported page count (${maxPages} pages).`,
      );
    }

    const extracted = await extractText(pdf, { mergePages: false });
    const rawPages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];

    const pages: ExtractedPdfPage[] = [];
    let nonEmptyPageCount = 0;
    let totalChars = 0;

    for (let i = 0; i < totalPages; i++) {
      const rawText = rawPages[i] ?? '';
      const normalized = normalizeExtractedText(rawText);
      totalChars += normalized.length;

      if (totalChars > maxTotalChars) {
        throw new PdfExtractionError(
          'EXTRACTION_FAILED',
          `Extracted text exceeds the configured safety limit (${maxTotalChars} characters).`,
        );
      }

      if (normalized.length > 0) {
        nonEmptyPageCount += 1;
      }

      pages.push({
        pageNumber: i + 1,
        text: normalized,
        charCount: normalized.length,
      });
    }

    if (nonEmptyPageCount === 0 || totalChars === 0) {
      throw new PdfExtractionError(
        'NO_EXTRACTABLE_TEXT',
        'This PDF contains no extractable text. Scanned or image-only PDFs require OCR before indexing (not yet supported).',
      );
    }

    return {
      pageCount: totalPages,
      pages,
      nonEmptyPageCount,
      totalChars,
    };
  } catch (err) {
    if (err instanceof PdfExtractionError) {
      throw err;
    }
    throw new PdfExtractionError(
      'MALFORMED_PDF',
      err instanceof Error && err.message
        ? `Failed to parse PDF document: ${err.message}`
        : 'Failed to parse PDF document.',
      { cause: err },
    );
  } finally {
    const destroyable = pdf as { destroy?: () => Promise<void> } | null;
    if (destroyable && typeof destroyable.destroy === 'function') {
      await destroyable.destroy().catch(() => undefined);
    }
  }
}
