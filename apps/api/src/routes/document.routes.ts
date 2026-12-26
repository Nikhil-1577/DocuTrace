import {
  ErrorCode,
  listChunksQuerySchema,
  listDocumentsQuerySchema,
  objectIdSchema,
  type DocumentResponse,
  type StorageProvider,
} from '@docutrace/shared';
import { Router } from 'express';
import type { Db } from 'mongodb';
import type { Env } from '../config/env.js';
import { createAuthenticateMiddleware } from '../middleware/authenticate.js';
import { createPdfUploadMiddleware } from '../middleware/upload.js';
import {
  deleteUserDocument,
  getDocumentProcessingInfo,
  getUserDocumentById,
  listDocumentChunks,
  listUserDocuments,
  uploadDocument,
} from '../services/document.service.js';
import { AppError } from '../utils/errors.js';

export function createDocumentRouter(
  db: Db,
  env: Env,
  storage: StorageProvider,
): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);
  const maxUploadSizeBytes = env.MAX_UPLOAD_SIZE_MB * 1024 * 1024;
  const uploadSinglePdf = createPdfUploadMiddleware(maxUploadSizeBytes);

  router.use(authenticate);

  router.post('/', uploadSinglePdf, async (req, res) => {
    const result = await uploadDocument({
      db,
      storage,
      ownerId: req.auth!.userId,
      file: req.file,
      maxUploadSizeBytes,
      maxJobAttempts: env.JOB_MAX_ATTEMPTS,
      log: req.log,
    });
    res.status(201).json(result);
  });

  router.get('/', async (req, res) => {
    const parsedQuery = listDocumentsQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      throw new AppError({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Invalid query parameters.',
        details: parsedQuery.error.issues.map((issue) => ({
          field: issue.path.join('.') || 'query',
          message: issue.message,
        })),
      });
    }

    const result = await listUserDocuments({
      db,
      ownerId: req.auth!.userId,
      query: parsedQuery.data,
    });
    res.status(200).json(result);
  });

  router.get('/:id/processing', async (req, res) => {
    const parsedId = objectIdSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      throw new AppError({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Enter a valid document identifier.',
      });
    }

    const result = await getDocumentProcessingInfo({
      db,
      ownerId: req.auth!.userId,
      documentId: parsedId.data,
    });
    res.status(200).json(result);
  });

  router.get('/:id/chunks', async (req, res) => {
    const parsedId = objectIdSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      throw new AppError({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Enter a valid document identifier.',
      });
    }

    const parsedQuery = listChunksQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      throw new AppError({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Invalid chunk query parameters.',
        details: parsedQuery.error.issues.map((issue) => ({
          field: issue.path.join('.') || 'query',
          message: issue.message,
        })),
      });
    }

    const result = await listDocumentChunks({
      db,
      ownerId: req.auth!.userId,
      documentId: parsedId.data,
      query: parsedQuery.data,
    });
    res.status(200).json(result);
  });

  router.get('/:id', async (req, res) => {
    const parsedId = objectIdSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      throw new AppError({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Enter a valid document identifier.',
      });
    }

    const document = await getUserDocumentById({
      db,
      ownerId: req.auth!.userId,
      documentId: parsedId.data,
    });
    const response: DocumentResponse = { document };
    res.status(200).json(response);
  });

  router.delete('/:id', async (req, res) => {
    const parsedId = objectIdSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      throw new AppError({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Enter a valid document identifier.',
      });
    }

    const result = await deleteUserDocument({
      db,
      storage,
      ownerId: req.auth!.userId,
      documentId: parsedId.data,
      log: req.log,
    });
    res.status(200).json(result);
  });

  return router;
}
