import type { HealthResponse } from '@docutrace/shared';
import { Router } from 'express';
import { pingDatabase } from '../database/client.js';

export function createHealthRouter(): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const isConnected = await pingDatabase();
    const response: HealthResponse = {
      status: isConnected ? 'ok' : 'degraded',
      database: isConnected ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    };
    res.status(isConnected ? 200 : 503).json(response);
  });

  return router;
}

