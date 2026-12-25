import { useEffect, useState } from 'react';
import api from '../../utils/api';
import { useLiveTick } from '../../utils/live';

// One report from the server: { data, loading, error, retry }. Keeps what is
// on screen while the next loads, and reloads by itself on live pages.
export const useReport = (url, params = {}) => {
  const tick = useLiveTick();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify({ url, params });
  const [result, setResult] = useState({ key: null, body: null, error: null });

  useEffect(() => {
    let stale = false;
    const ask = JSON.parse(key);
    api
      .get(ask.url, { params: ask.params })
      .then((res) => !stale && setResult({ key, body: res.data, error: null }))
      .catch((e) => {
        if (stale) return;
        // A live reload that fails leaves the figures already shown
        setResult((r) => ({
          key,
          body: r.key === key ? r.body : null,
          error: e.response?.data?.message || 'Could not load'
        }));
      });
    return () => {
      stale = true;
    };
  }, [key, attempt, tick]);

  return {
    data: result.body?.data ?? null,
    body: result.body,
    loading: result.key !== key,
    error: result.key === key ? result.error : null,
    retry: () => setAttempt((n) => n + 1)
  };
};
