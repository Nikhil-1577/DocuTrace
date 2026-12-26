import { semanticSearchSchema } from '@docutrace/shared';
import type { EmbeddingProvider } from '@docutrace/shared/intelligence';
import { Router } from 'express';
import type { Db } from 'mongodb';
import type { Env } from '../config/env.js';
import { createAuthenticateMiddleware } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { runSemanticSearch } from '../services/search.service.js';

export function createSearchRouter(
  db: Db,
  env: Env,
  embeddingProvider: EmbeddingProvider | null,
): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);

  router.use(authenticate);

  router.post('/', validateBody(semanticSearchSchema), async (req, res) => {
    const result = await runSemanticSearch({
      db,
      env,
      embeddingProvider,
      ownerId: req.auth!.userId,
      input: req.body,
      log: req.log,
    });
    res.status(200).json(result);
  });

  return router;
}
