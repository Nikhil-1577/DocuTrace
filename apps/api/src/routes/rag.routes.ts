import { ErrorCode, objectIdSchema, ragQuerySchema, type RagSseEvent } from '@docutrace/shared';
import type { EmbeddingProvider, GenerationProvider } from '@docutrace/shared/intelligence';
import { Router, type Response } from 'express';
import type { Db } from 'mongodb';
import type { Env } from '../config/env.js';
import { createAuthenticateMiddleware } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import {
  answerRagQuestion,
  getRagAnswerSources,
  streamRagAnswer,
} from '../services/rag.service.js';
import { AppError } from '../utils/errors.js';

function waitForDrainOrClose(res: Response, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || res.writableEnded || res.destroyed) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('close', onClose);
      signal.removeEventListener('abort', onAbort);
    };
    const onDrain = () => {
      cleanup();
      resolve(!signal.aborted && !res.writableEnded && !res.destroyed);
    };
    const onClose = () => {
      cleanup();
      resolve(false);
    };
    const onAbort = () => {
      cleanup();
      resolve(false);
    };
    res.once('drain', onDrain);
    res.once('close', onClose);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createSseEmitter(
  res: Response,
  requestId: string,
  signal?: AbortSignal,
) {
  let closed = false;
  let terminalSent = false;

  const markClosed = () => {
    closed = true;
  };

  const emit = async (payload: RagSseEvent): Promise<boolean> => {
    // Reject ALL events (not only terminal events) after close or terminal emission.
    if (terminalSent || closed || signal?.aborted || res.writableEnded || res.destroyed) {
      return false;
    }

    const isTerminal = payload.event === 'done' || payload.event === 'error';
    const data =
      payload.event === 'error'
        ? { ...payload.data, requestId }
        : payload.data;

    const ok = res.write(`event: ${payload.event}\ndata: ${JSON.stringify(data)}\n\n`);

    if (isTerminal) {
      terminalSent = true;
    }

    if (!ok && !isTerminal && signal) {
      return waitForDrainOrClose(res, signal);
    }

    return true;
  };

  const hasTerminal = () => terminalSent;
  const isClosed = () => closed || res.writableEnded || res.destroyed;

  return { emit, markClosed, hasTerminal, isClosed };
}

export function createRagRouter(
  db: Db,
  env: Env,
  embeddingProvider: EmbeddingProvider | null,
  generationProvider: GenerationProvider | null,
): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);

  router.use(authenticate);

  router.post('/query', validateBody(ragQuerySchema), async (req, res) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    try {
      const result = await answerRagQuestion({
        db,
        env,
        embeddingProvider,
        generationProvider,
        ownerId: req.auth!.userId,
        input: req.body,
        signal: controller.signal,
        log: req.log,
      });
      if (!res.writableEnded) {
        res.status(200).json(result);
      }
    } finally {
      res.off('close', onClose);
    }
  });

  router.post('/stream', validateBody(ragQuerySchema), async (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    const sse = createSseEmitter(res, req.requestId, abortController.signal);

    const onDisconnect = () => {
      if (!res.writableEnded) {
        sse.markClosed();
        abortController.abort();
      }
    };
    // Listen on `res.close` (NOT `req.close`, which fires on Node 22 / Express 5 after POST body read).
    res.on('close', onDisconnect);

    try {
      await streamRagAnswer({
        db,
        env,
        embeddingProvider,
        generationProvider,
        ownerId: req.auth!.userId,
        input: req.body,
        signal: abortController.signal,
        emit: sse.emit,
        log: req.log,
      });
    } catch (err) {
      if (!abortController.signal.aborted && !sse.isClosed() && !sse.hasTerminal()) {
        if (err instanceof AppError) {
          await sse.emit({
            event: 'error',
            data: { code: err.code, message: err.message },
          });
        } else {
          req.log?.error({ err }, 'Unhandled error during RAG SSE stream');
          await sse.emit({
            event: 'error',
            data: {
              code: ErrorCode.INTERNAL_ERROR,
              message: 'An unexpected error occurred while streaming the answer.',
            },
          });
        }
      }
    } finally {
      res.off('close', onDisconnect);
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  });

  router.get('/answers/:id/sources', async (req, res) => {
    const parsedId = objectIdSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      throw new AppError({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Enter a valid answer identifier.',
      });
    }

    const result = await getRagAnswerSources({
      db,
      ownerId: req.auth!.userId,
      answerId: parsedId.data,
    });
    res.status(200).json(result);
  });

  return router;
}
