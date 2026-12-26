import type { LoginInput, RegisterInput, SafeUser } from '@docutrace/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { registerRefreshHandler, setAccessToken } from '../../services/apiClient';
import { authApi } from '../../services/authApi';

interface AuthContextValue {
  user: SafeUser | null;
  isAuthenticated: boolean;
  isInitializing: boolean;
  login: (input: LoginInput) => Promise<SafeUser>;
  register: (input: RegisterInput) => Promise<SafeUser>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SafeUser | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const bootstrappedRef = useRef(false);

  const performRefresh = useCallback(async (): Promise<string | null> => {
    try {
      const response = await authApi.refresh();
      setAccessToken(response.accessToken);
      setUser(response.user);
      return response.accessToken;
    } catch {
      setAccessToken(null);
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    registerRefreshHandler(performRefresh);
  }, [performRefresh]);

  useEffect(() => {
    // Guard against React StrictMode double-invoking rotating refresh tokens on mount.
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;

    async function hydrateSession(): Promise<void> {
      try {
        if (!authApi.hasCsrfCookie()) {
          setAccessToken(null);
          setUser(null);
          return;
        }
        await performRefresh();
      } finally {
        setIsInitializing(false);
      }
    }

    void hydrateSession();
  }, [performRefresh]);

  const login = useCallback(async (input: LoginInput): Promise<SafeUser> => {
    const response = await authApi.login(input);
    setAccessToken(response.accessToken);
    setUser(response.user);
    return response.user;
  }, []);

  const register = useCallback(async (input: RegisterInput): Promise<SafeUser> => {
    const response = await authApi.register(input);
    return response.user;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await authApi.logout();
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const refreshProfile = useCallback(async (): Promise<void> => {
    const response = await authApi.me();
    setUser(response.user);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: user !== null,
      isInitializing,
      login,
      register,
      logout,
      refreshProfile,
    }),
    [user, isInitializing, login, register, logout, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

