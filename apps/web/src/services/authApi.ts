import type {
  AuthTokenResponse,
  HealthResponse,
  LoginInput,
  LogoutResponse,
  MeResponse,
  RegisterInput,
  RegisterResponse,
} from '@docutrace/shared';
import { apiRequest, getCookieValue } from './apiClient';

export const authApi = {
  register(input: RegisterInput): Promise<RegisterResponse> {
    return apiRequest<RegisterResponse>('/api/auth/register', {
      method: 'POST',
      body: input,
      skipAuth: true,
      retryOnUnauthorized: false,
    });
  },

  login(input: LoginInput): Promise<AuthTokenResponse> {
    return apiRequest<AuthTokenResponse>('/api/auth/login', {
      method: 'POST',
      body: input,
      skipAuth: true,
      retryOnUnauthorized: false,
    });
  },

  hasCsrfCookie(): boolean {
    return Boolean(getCookieValue('dt_csrf'));
  },

  refresh(): Promise<AuthTokenResponse> {
    return apiRequest<AuthTokenResponse>('/api/auth/refresh', {
      method: 'POST',
      skipAuth: true,
      includeCsrf: true,
      retryOnUnauthorized: false,
    });
  },

  logout(): Promise<LogoutResponse> {
    return apiRequest<LogoutResponse>('/api/auth/logout', {
      method: 'POST',
      skipAuth: true,
      includeCsrf: true,
      retryOnUnauthorized: false,
    });
  },

  me(): Promise<MeResponse> {
    return apiRequest<MeResponse>('/api/auth/me', {
      method: 'GET',
    });
  },

  health(): Promise<HealthResponse> {
    return apiRequest<HealthResponse>('/api/health', {
      method: 'GET',
      skipAuth: true,
      retryOnUnauthorized: false,
    });
  },
};

