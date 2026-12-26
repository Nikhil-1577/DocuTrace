import {
  loginSchema,
  registerSchema,
  type LogoutResponse,
  type MeResponse,
  type RegisterResponse,
} from '@docutrace/shared';
import { Router } from 'express';
import type { Db } from 'mongodb';
import {
  CSRF_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  getClearCsrfCookieOptions,
  getClearRefreshCookieOptions,
  getCsrfCookieOptions,
  getRefreshCookieOptions,
} from '../config/cookies.js';
import type { Env } from '../config/env.js';
import { createAuthenticateMiddleware } from '../middleware/authenticate.js';
import { createCsrfProtection } from '../middleware/csrf.js';
import { validateBody } from '../middleware/validate.js';
import {
  getAuthenticatedUserProfile,
  loginUser,
  logoutUser,
  refreshSession,
  registerUser,
} from '../services/auth.service.js';

export function createAuthRouter(db: Db, env: Env): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(env);
  const csrfProtection = createCsrfProtection(env);

  router.post('/register', validateBody(registerSchema), async (req, res) => {
    const user = await registerUser(db, req.body, req.log);
    const response: RegisterResponse = { user };
    res.status(201).json(response);
  });

  router.post('/login', validateBody(loginSchema), async (req, res) => {
    const result = await loginUser(db, req.body, env, req.log);
    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions(env));
    res.cookie(CSRF_COOKIE_NAME, result.csrfToken, getCsrfCookieOptions(env));
    res.status(200).json(result.authResponse);
  });

  router.post('/refresh', csrfProtection, async (req, res) => {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    try {
      const result = await refreshSession(
        db,
        typeof rawRefreshToken === 'string' ? rawRefreshToken : undefined,
        env,
        req.log,
      );
      res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions(env));
      res.cookie(CSRF_COOKIE_NAME, result.csrfToken, getCsrfCookieOptions(env));
      res.status(200).json(result.authResponse);
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions(env));
      res.clearCookie(CSRF_COOKIE_NAME, getClearCsrfCookieOptions(env));
      throw err;
    }
  });

  router.post('/logout', csrfProtection, async (req, res) => {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    await logoutUser(
      db,
      typeof rawRefreshToken === 'string' ? rawRefreshToken : undefined,
      req.log,
    );
    res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions(env));
    res.clearCookie(CSRF_COOKIE_NAME, getClearCsrfCookieOptions(env));
    const response: LogoutResponse = {
      success: true,
      message: 'Signed out successfully.',
    };
    res.status(200).json(response);
  });

  router.get('/me', authenticate, async (req, res) => {
    const userId = req.auth!.userId;
    const user = await getAuthenticatedUserProfile(db, userId);
    const response: MeResponse = { user };
    res.status(200).json(response);
  });

  return router;
}

