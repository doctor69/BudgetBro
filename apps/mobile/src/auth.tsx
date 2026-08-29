/**
 * Session state. The JWT lives in the device keychain via expo-secure-store,
 * never in AsyncStorage.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { api, ApiError, type User } from './api';
import { deriveClientVerifier } from './crypto';

const TOKEN_KEY = 'budgetbro.token';

interface AuthState {
  token: string | null;
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  // Restore the session on cold start, dropping it if the server rejects it.
  useEffect(() => {
    (async () => {
      try {
        const stored = await SecureStore.getItemAsync(TOKEN_KEY);
        if (stored) {
          const { user: me } = await api.me(stored);
          setToken(stored);
          setUser(me);
        }
      } catch (error) {
        if (error instanceof ApiError && error.isAuthError) {
          await SecureStore.deleteItemAsync(TOKEN_KEY);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const establish = useCallback(async (newToken: string) => {
    await SecureStore.setItemAsync(TOKEN_KEY, newToken);
    setToken(newToken);
    const { user: me } = await api.me(newToken);
    setUser(me);
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      // The raw password never leaves the device -- see src/crypto.ts.
      const verifier = deriveClientVerifier(password, email);
      const { token: newToken } = await api.login({ email, password: verifier });
      await establish(newToken);
    },
    [establish],
  );

  const signUp = useCallback(
    async (email: string, password: string) => {
      const verifier = deriveClientVerifier(password, email);
      const { token: newToken } = await api.signup({ email, password: verifier });
      await establish(newToken);
    },
    [establish],
  );

  const signOut = useCallback(async () => {
    const current = token;
    setToken(null);
    setUser(null);
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    // Best effort: the local session is already gone either way.
    if (current) await api.logout(current).catch(() => undefined);
  }, [token]);

  const refreshUser = useCallback(async () => {
    if (!token) return;
    const { user: me } = await api.me(token);
    setUser(me);
  }, [token]);

  const value = useMemo(
    () => ({ token, user, loading, signIn, signUp, signOut, refreshUser }),
    [token, user, loading, signIn, signUp, signOut, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside an AuthProvider');
  return context;
}

/** Token plus a helper that signs out when the server says the session died. */
export function useSession() {
  const { token, signOut } = useAuth();
  const handle = useCallback(
    async (error: unknown) => {
      if (error instanceof ApiError && error.isAuthError) await signOut();
    },
    [signOut],
  );
  return { token, handleAuthError: handle };
}
