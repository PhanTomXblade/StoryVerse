import { fetch as expoFetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { getRandomBytesAsync } from 'expo-crypto';
import Constants from 'expo-constants';

const configured = process.env.EXPO_PUBLIC_API_URL;
export const localDevelopment = __DEV__ || Constants.expoConfig?.extra?.localPreview === true;
const base = configured?.replace(/\/$/, '') || (localDevelopment ? 'http://10.0.2.2:4000/api' : '');
const storageKey = 'storyverse-refresh';
const guestStorageKey = 'storyverse-device';
export type User = { id: string; name: string; email: string | null; guest?: boolean; avatar?: string; imageCredits: number; preferences: { notifications: boolean; privateProfile: boolean } };
export type Credentials = { accessToken: string; refreshToken: string; user: User };
let credentials: Credentials | null = null;
let refreshing: Promise<Credentials | null> | null = null;
let version = 0;

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function errorFor(response: { status: number; json(): Promise<unknown> }) {
  const payload = await response.json().catch(() => null) as { error?: string } | null;
  return new ApiError(response.status, payload?.error ?? 'The request could not be completed.');
}

async function send(path: string, options: RequestInit = {}) {
  if (!base) throw new ApiError(503, 'The app’s API address is missing.');
  try { return await fetch(base + path, options); }
  catch { throw new ApiError(0, 'Could not reach StoryVerse. Check your connection and try again.'); }
}

export async function setCredentials(value: Credentials | null) {
  version += 1;
  credentials = value;
  if (value) await SecureStore.setItemAsync(storageKey, value.refreshToken);
  else await SecureStore.deleteItemAsync(storageKey);
}

export function restore() {
  if (refreshing) return refreshing;
  const expected = version;
  refreshing = (async () => {
    const refreshToken = await SecureStore.getItemAsync(storageKey);
    if (!refreshToken) return null;
    const response = await send('/auth/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }),
    });
    if (version !== expected) return credentials;
    if (response.status === 401) { await setCredentials(null); return null; }
    if (!response.ok) throw await errorFor(response);
    const value: Credentials = await response.json();
    if (version === expected) await setCredentials(value);
    return credentials;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export async function signOut() {
  const refreshToken = credentials?.refreshToken ?? await SecureStore.getItemAsync(storageKey);
  await setCredentials(null);
  if (refreshToken) await send('/auth/logout', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }),
  }).catch(() => undefined);
}

export async function startGuestSession() {
  let deviceKey = await SecureStore.getItemAsync(guestStorageKey);
  if (!deviceKey) {
    const bytes = await getRandomBytesAsync(32);
    deviceKey = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(guestStorageKey, deviceKey);
  }
  const next = await api<Credentials>('/auth/guest', 'POST', { deviceKey });
  await setCredentials(next);
  return next;
}

export async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  if (path.startsWith('/api-keys') && (!base.startsWith('https://') &&
    !(localDevelopment && /^http:\/\/(10\.0\.2\.2|127\.0\.0\.1|localhost)(:\d+)?\/api$/.test(base)))) {
    throw new ApiError(400, 'Connect to StoryVerse over HTTPS to manage API keys.');
  }
  const request = () => send(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(credentials ? { Authorization: 'Bearer ' + credentials.accessToken } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let response = await request();
  if (response.status === 401 && credentials && await restore()) response = await request();
  if (!response.ok) throw await errorFor(response);
  return response.status === 204 ? undefined as T : response.json();
}

export async function streamTurn<T>(session: string, body: object, onDelta: (delta: string) => void) {
  const request = () => expoFetch(base + '/sessions/' + session + '/messages', {
    method: 'POST', headers: {
      'Content-Type': 'application/json', Accept: 'application/x-ndjson',
      Authorization: 'Bearer ' + credentials?.accessToken,
    }, body: JSON.stringify(body),
  });
  let response = await request();
  if (response.status === 401 && await restore()) response = await request();
  if (!response.ok) throw await errorFor(response);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('This response could not be streamed.');
  const decoder = new TextDecoder();
  let buffer = '';
  let sessionData: T | undefined;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf('\n');
      while (end >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (line) {
          const event = JSON.parse(line) as { delta?: string; session?: T; error?: string };
          if (event.error) throw new Error(event.error);
          if (event.delta) onDelta(event.delta);
          if (event.session) sessionData = event.session;
        }
        end = buffer.indexOf('\n');
      }
    }
  } finally { reader.releaseLock(); }
  if (!sessionData) throw new Error('The turn was interrupted. Retry to recover your progress.');
  return sessionData;
}

