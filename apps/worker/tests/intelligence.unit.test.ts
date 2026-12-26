import {
  chunkPages,
  estimateTokenCount,
  extractPdfPages,
  GeminiEmbeddingProvider,
  PdfExtractionError,
  probeGenerationModel,
  validateEmbeddingVector,
} from '@docutrace/shared/intelligence';
import { describe, expect, it, vi } from 'vitest';
import { buildTextPdf, deterministicVector } from './helpers/pdfFixture.js';

describe('PDF extraction service', () => {
  it('extracts text from a single-page text PDF', async () => {
    const pdf = buildTextPdf(['Hello DocuTrace.\nSecond line on page one.']);
    const result = await extractPdfPages(pdf);
    expect(result.pageCount).toBe(1);
    expect(result.nonEmptyPageCount).toBe(1);
    expect(result.pages[0]?.pageNumber).toBe(1);
    expect(result.pages[0]?.text).toContain('Hello DocuTrace.');
    expect(result.pages[0]?.text).toContain('Second line on page one.');
  });

  it('extracts multiple pages preserving page numbers and handling blank pages', async () => {
    const pdf = buildTextPdf(['Alpha content page one.', '', 'Gamma content page three.']);
    const result = await extractPdfPages(pdf);
    expect(result.pageCount).toBe(3);
    expect(result.nonEmptyPageCount).toBe(2);
    expect(result.pages[0]?.text).toContain('Alpha content page one.');
    expect(result.pages[1]?.text).toBe('');
    expect(result.pages[2]?.pageNumber).toBe(3);
    expect(result.pages[2]?.text).toContain('Gamma content page three.');
  });

  it('rejects empty buffer and corrupted PDF', async () => {
    await expect(extractPdfPages(Buffer.alloc(0))).rejects.toThrow(PdfExtractionError);
    await expect(extractPdfPages(Buffer.from('not a real pdf file'))).rejects.toThrow(
      PdfExtractionError,
    );
  });

  it('rejects PDF with no extractable text as NO_EXTRACTABLE_TEXT (no fake OCR)', async () => {
    const blankPdf = buildTextPdf(['', '   ']);
    await expect(extractPdfPages(blankPdf)).rejects.toMatchObject({
      code: 'NO_EXTRACTABLE_TEXT',
      retryable: false,
    });
  });
});

describe('Deterministic text chunking service', () => {
  it('chunks normal paragraphs and preserves page numbers', () => {
    const chunks = chunkPages(
      [
        { pageNumber: 1, text: 'First page paragraph one.\n\nFirst page paragraph two.', charCount: 51 },
        { pageNumber: 2, text: 'Second page content.', charCount: 20 },
      ],
      { targetTokens: 200, maxTokens: 300, overlapTokens: 20 },
    );

    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.pageNumber).toBe(1);
    expect(chunks[0]?.chunkIndex).toBe(0);
    expect(chunks[1]?.pageNumber).toBe(2);
    expect(chunks[1]?.chunkIndex).toBe(1);
  });

  it('splits very long paragraphs safely within maxTokens and preserves overlap', () => {
    const longParagraph = Array.from(
      { length: 120 },
      (_, i) => `Sentence number ${i + 1} explains DocuTrace architecture clearly.`,
    ).join(' ');

    const chunks = chunkPages(
      [{ pageNumber: 4, text: longParagraph, charCount: longParagraph.length }],
      { targetTokens: 150, maxTokens: 220, overlapTokens: 30 },
    );

    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) {
      expect(chunk.pageNumber).toBe(4);
      expect(chunk.text.trim().length).toBeGreaterThan(0);
      expect(estimateTokenCount(chunk.text)).toBeLessThanOrEqual(220);
    }

    // Confirm overlap between consecutive chunks on the same page
    const firstTailWords = chunks[0]!.text.split(/\s+/).slice(-4).join(' ');
    expect(chunks[1]!.text).toContain(firstTailWords);
  });

  it('returns empty array for blank pages without creating empty chunks', () => {
    const chunks = chunkPages([{ pageNumber: 1, text: '   \n\n  ', charCount: 0 }]);
    expect(chunks).toEqual([]);
  });
});

describe('Gemini embedding provider (mocked)', () => {
  it('validates dimensions and finite numeric values strictly', () => {
    const valid = deterministicVector(0, 768);
    expect(validateEmbeddingVector(valid, 768)).toHaveLength(768);

    expect(() => validateEmbeddingVector(valid.slice(0, 10), 768)).toThrow(/dimension mismatch/i);

    const withNaN = [...valid];
    withNaN[5] = Number.NaN;
    expect(() => validateEmbeddingVector(withNaN, 768)).toThrow(/non-finite/i);
  });

  it('retries on 429 and transient 5xx failures, then succeeds', async () => {
    const sleepMock = vi.fn().mockResolvedValue(undefined);
    let calls = 0;
    const client = {
      models: {
        embedContent: vi.fn().mockImplementation(async () => {
          calls += 1;
          if (calls === 1) {
            const err = Object.assign(new Error('Rate limit exceeded'), { status: 429 });
            throw err;
          }
          if (calls === 2) {
            const err = Object.assign(new Error('Internal error'), { status: 503 });
            throw err;
          }
          return { embeddings: [{ values: deterministicVector(1, 768) }] };
        }),
      },
    };

    const provider = new GeminiEmbeddingProvider({
      apiKey: 'mock-key',
      model: 'gemini-embedding-2',
      dimensions: 768,
      maxRetries: 3,
      baseRetryDelayMs: 50,
      client,
      sleep: sleepMock,
    });

    const vectors = await provider.embedDocuments(['hello world']);
    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(768);
    expect(calls).toBe(3);
    expect(sleepMock).toHaveBeenCalledTimes(2);
  });

  it('fails immediately without retrying on auth errors (401/403)', async () => {
    const sleepMock = vi.fn().mockResolvedValue(undefined);
    const embedContent = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('API key not valid'), { status: 403 }));

    const provider = new GeminiEmbeddingProvider({
      apiKey: 'bad-key',
      model: 'gemini-embedding-2',
      dimensions: 768,
      maxRetries: 3,
      client: { models: { embedContent } },
      sleep: sleepMock,
    });

    await expect(provider.embedQuery('hello')).rejects.toMatchObject({
      code: 'EMBEDDING_AUTH_ERROR',
      retryable: false,
    });
    expect(embedContent).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it('sends one request per document string in order with RETRIEVAL_DOCUMENT and 768 dims', async () => {
    const inputs = ['chunk-0', 'chunk-1', 'chunk-2', 'chunk-3', 'chunk-4'];
    const embedContent = vi.fn().mockImplementation(async (params: { contents: string | string[] }) => {
      const idx = inputs.indexOf(params.contents as string);
      return { embeddings: [{ values: deterministicVector(idx, 768) }] };
    });

    const provider = new GeminiEmbeddingProvider({
      apiKey: 'mock-key',
      model: 'gemini-embedding-2',
      dimensions: 768,
      batchSize: 2,
      client: { models: { embedContent } },
      sleep: vi.fn().mockResolvedValue(undefined),
    });

    const vectors = await provider.embedDocuments(inputs);

    expect(embedContent).toHaveBeenCalledTimes(5);
    expect(vectors).toHaveLength(5);

    inputs.forEach((text, idx) => {
      const callArg = embedContent.mock.calls[idx]?.[0];
      expect(typeof callArg.contents).toBe('string');
      expect(callArg.contents).toBe(text);
      expect(callArg.model).toBe('gemini-embedding-2');
      expect(callArg.config).toEqual({
        outputDimensionality: 768,
        taskType: 'RETRIEVAL_DOCUMENT',
      });
      expect(vectors[idx]).toEqual(deterministicVector(idx, 768));
      expect(vectors[idx]).toHaveLength(768);
    });
  });

  it('uses RETRIEVAL_QUERY with a single string for embedQuery', async () => {
    const embedContent = vi.fn().mockResolvedValue({
      embeddings: [{ values: deterministicVector(3, 768) }],
    });

    const provider = new GeminiEmbeddingProvider({
      apiKey: 'mock-key',
      model: 'gemini-embedding-2',
      dimensions: 768,
      client: { models: { embedContent } },
      sleep: vi.fn().mockResolvedValue(undefined),
    });

    const vector = await provider.embedQuery('search query');

    expect(embedContent).toHaveBeenCalledTimes(1);
    expect(embedContent).toHaveBeenCalledWith({
      model: 'gemini-embedding-2',
      contents: 'search query',
      config: {
        outputDimensionality: 768,
        taskType: 'RETRIEVAL_QUERY',
      },
    });
    expect(vector).toHaveLength(768);
    expect(vector).toEqual(deterministicVector(3, 768));
  });

  it('rejects malformed vectors returned by the SDK without skipping', async () => {
    let call = 0;
    const embedContent = vi.fn().mockImplementation(async () => {
      call += 1;
      if (call === 1) {
        return { embeddings: [{ values: deterministicVector(0, 768) }] };
      }
      // Second chunk returns wrong dimensions
      return { embeddings: [{ values: [0.1, 0.2] }] };
    });

    const provider = new GeminiEmbeddingProvider({
      apiKey: 'mock-key',
      model: 'gemini-embedding-2',
      dimensions: 768,
      maxRetries: 2,
      client: { models: { embedContent } },
      sleep: vi.fn().mockResolvedValue(undefined),
    });

    await expect(provider.embedDocuments(['chunk-a', 'chunk-b'])).rejects.toMatchObject({
      code: 'EMBEDDING_INVALID_VECTOR',
      retryable: false,
    });
    expect(embedContent).toHaveBeenCalledTimes(2);
  });
});

// Opt-in live Gemini integration test — skipped unless RUN_LIVE_GEMINI_TESTS=1 and GEMINI_API_KEY are set.
const runLive =
  process.env.RUN_LIVE_GEMINI_TESTS === '1' && Boolean(process.env.GEMINI_API_KEY);

describe.skipIf(!runLive)('Live Gemini connectivity (opt-in)', () => {
  it('connects to gemini-embedding-2 (768d)', async () => {
    const apiKey = process.env.GEMINI_API_KEY!;
    const expectedDims = Number(process.env.GEMINI_EMBEDDING_DIMENSIONS ?? 768);
    const provider = new GeminiEmbeddingProvider({
      apiKey,
      model: process.env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-2',
      dimensions: expectedDims,
    });

    const vec = await provider.embedQuery('DocuTrace connectivity probe');
    expect(vec).toHaveLength(expectedDims);
    expect(vec.every(Number.isFinite)).toBe(true);
  });

  it(
    'connects to gemini-4-hydrogen via Interactions API',
    async () => {
      const apiKey = process.env.GEMINI_API_KEY!;
      const gen = await probeGenerationModel({
        apiKey,
        model: process.env.GEMINI_GENERATION_MODEL ?? 'gemini-4-hydrogen',
      });
      expect(gen.ok).toBe(true);
      expect(gen.sampleOutput.length).toBeGreaterThan(0);
    },
    120_000,
  );
});
