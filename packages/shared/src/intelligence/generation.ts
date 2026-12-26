import { GoogleGenAI } from '@google/genai';

export interface GenerationConnectivityResult {
  ok: true;
  model: string;
  sampleOutput: string;
}

/**
 * Minimal Phase 3 Gemini Interactions API wrapper for `gemini-4-hydrogen`.
 * Phase 4 will build citation-grounded RAG and streaming chat on top of this.
 */
export async function probeGenerationModel(params: {
  apiKey: string;
  model: string;
}): Promise<GenerationConnectivityResult> {
  if (!params.apiKey || params.apiKey.trim().length === 0) {
    throw new Error('GEMINI_API_KEY is required to probe the generation model.');
  }

  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const interaction = await ai.interactions.create({
    model: params.model,
    input: 'Reply with the single word: OK',
  });

  const response = interaction as {
    output_text?: string;
    outputs?: Array<{ text?: string }>;
  };
  const text =
    typeof response.output_text === 'string'
      ? response.output_text
      : response.outputs?.map((o) => o.text ?? '').join('').trim() ?? '';

  return {
    ok: true,
    model: params.model,
    sampleOutput: text.trim(),
  };
}
