import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { api } from '../services/api';
import { useAuth } from '../store/auth';

export function message(error: unknown) { return error instanceof Error ? error.message : 'Try again in a moment.'; }
export function useData<T>(path: string | null, refreshInterval?: number) {
  const { user } = useAuth();
  const key = path && user ? user.id + ':' + path : path;
  const [result, setResult] = useState<{ key: string; value?: T; error?: string }>();
  const [revision, setRevision] = useState(0);
  useFocusEffect(useCallback(() => {
    let active = true;
    let pending = false;
    const load = () => {
      if (!path || !key || pending) return;
      pending = true;
      void api<T>(path).then(value => { if (active) setResult({ key, value }); })
        .catch(error => { if (active) setResult(previous => ({ key, value: previous?.key === key ? previous.value : undefined, error: message(error) })); })
        .finally(() => { pending = false; });
    };
    load();
    const timer = path && key && refreshInterval ? setInterval(load, refreshInterval) : undefined;
    return () => { active = false; if (timer !== undefined) clearInterval(timer); };
  }, [key, path, revision, refreshInterval]));
  const matching = key && result?.key === key ? result : undefined;
  return { data: matching?.value, error: matching?.error, loading: Boolean(path && !matching), reload: () => setRevision(n => n + 1) };
}

