/** Tiny data-fetching hook: load on focus, expose refresh and error state. */
import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { ApiError } from './api';
import { useAuth } from './auth';

export function useApiData<T>(
  loader: (token: string) => Promise<T>,
  deps: unknown[] = [],
): {
  data: T | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
  refresh: () => Promise<void>;
  setData: (value: T) => void;
} {
  const { token, signOut } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const run = useCallback(
    async (isRefresh: boolean) => {
      if (!token) return;
      isRefresh ? setRefreshing(true) : setLoading(true);
      try {
        setData(await loader(token));
        setError(null);
      } catch (caught) {
        // An expired session is not an error to show; it is a sign-out.
        if (caught instanceof ApiError && caught.isAuthError) {
          await signOut();
          return;
        }
        setError(caught instanceof Error ? caught.message : 'Something went wrong');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, signOut, ...deps],
  );

  useFocusEffect(
    useCallback(() => {
      void run(false);
    }, [run]),
  );

  useEffect(() => {
    if (!token) setData(null);
  }, [token]);

  return {
    data,
    error,
    loading,
    refreshing,
    refresh: useCallback(() => run(true), [run]),
    setData,
  };
}
