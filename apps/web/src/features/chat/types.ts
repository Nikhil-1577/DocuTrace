import type { Citation, SearchBackend } from '@docutrace/shared';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'streaming' | 'done' | 'error';
  answerId?: string;
  citations?: Citation[];
  insufficientEvidence?: boolean;
  backend?: SearchBackend;
  warning?: string;
  retrievedCount?: number;
  errorMessage?: string;
  createdAt: string;
}
