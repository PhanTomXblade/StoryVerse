import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { api, restore, setCredentials, signOut, startGuestSession, type Credentials, type User } from '../services/api';
import { accountSignInEnabled } from '../services/account-mode';

type Auth = {
  user: User | null; busy: boolean; connectionError: string; reconnect: () => Promise<void>;
  login: (path: string, fields: object) => Promise<void>; logout: () => Promise<void>; update: (user: User) => void;
};
const Context = createContext<Auth | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, update] = useState<User | null>(null);
  const [busy, setBusy] = useState(true);
  const [connectionError, setConnectionError] = useState('');
  const pending = useRef<Promise<void> | null>(null);
  const reconnect = useCallback(() => {
    if (pending.current) return pending.current;
    setBusy(true);
    setConnectionError('');
    const request = (async () => {
      try {
        const saved = await restore();
        const session = saved ?? (accountSignInEnabled ? null : await startGuestSession());
        update(session?.user ?? null);
      } catch (error) {
        setConnectionError(error instanceof Error ? error.message : 'Could not connect to StoryVerse.');
        throw error;
      } finally {
        pending.current = null;
        setBusy(false);
      }
    })();
    pending.current = request;
    return request;
  }, []);
  useEffect(() => { void reconnect().catch(() => undefined); }, [reconnect]);
  async function login(path: string, fields: object) {
    const next = await api<Credentials>('/auth/' + path, 'POST', fields);
    await setCredentials(next);
    update(next.user);
  }
  async function logout() {
    await signOut();
    update(null);
    if (!accountSignInEnabled) await reconnect();
  }
  return <Context.Provider value={{ user, busy, connectionError, reconnect, login, logout, update }}>{children}</Context.Provider>;
}

export function useAuth() {
  const context = useContext(Context);
  if (!context) throw new Error('Authentication context is unavailable.');
  return context;
}

