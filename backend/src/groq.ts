import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { AiKeyrings } from './models.js';
import { HttpError } from './http.js';
import { groqKeyPattern, serverGroqKeys } from './config.js';

export const chatModel = () => process.env.GROQ_CHAT_MODEL || 'openai/gpt-oss-20b';
export const visionModel = () => process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';
export const moderationModel = () => process.env.GROQ_MODERATION_MODEL || 'openai/gpt-oss-safeguard-20b';
type Meter = { limit: number | null; remaining: number | null; reset: string | null };
export type Limits = { model: string; checkedAt: Date; requests: Meter; tokens: Meter };

function secret() {
  const value = process.env.AI_KEY_ENCRYPTION_SECRET || process.env.JWT_SECRET;
  if (!value || Buffer.byteLength(value) < 32) throw new HttpError(503, 'API key storage is unavailable.');
  return value;
}

export function keyDigest(owner: string, key: string) {
  return createHmac('sha256', secret()).update('ai-key-digest:' + owner + ':' + key).digest('hex');
}

function encryptionKey() {
  return createHmac('sha256', secret()).update('storyverse-api-key-v1').digest();
}

function identity(owner: string, id: string, revision: string) {
  return Buffer.from(owner + ':' + id + ':' + revision, 'utf8');
}

export function sealKey(key: string, owner: string, id: string, revision: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(identity(owner, id, revision));
  return Buffer.concat([iv, cipher.update(key, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}

function unsealKey(value: string, owner: string, id: string, revision: string) {
  try {
    const bytes = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12));
    decipher.setAAD(identity(owner, id, revision));
    decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8');
  } catch {
    throw new HttpError(503, 'This API key could not be opened. Replace it in API Keys.');
  }
}

function providerLimits(headers: Headers, model: string): Limits | undefined {
  const number = (name: string) => {
    const value = headers.get('x-ratelimit-' + name);
    if (!value || !/^\d+$/.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  };
  const read = (kind: string): Meter => ({
    limit: number('limit-' + kind),
    remaining: number('remaining-' + kind),
    reset: headers.get('x-ratelimit-reset-' + kind)?.slice(0, 40) ?? null,
  });
  const requests = read('requests');
  const tokens = read('tokens');
  if ([requests, tokens].every(meter => meter.limit === null && meter.remaining === null)) return;
  return { model, requests, tokens, checkedAt: new Date() };
}

async function request(path: string, key: string, body?: object) {
  if (!groqKeyPattern.test(key)) {
    throw new HttpError(422, 'Set a Groq API key in Profile or GROQ_API_KEY in backend/.env.');
  }
  try {
    return await fetch('https://api.groq.com/openai/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(body ? 110000 : 10000),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.cause as NodeJS.ErrnoException | undefined : undefined;
    if (cause?.code === 'EACCES' || cause?.code === 'EPERM') {
      throw new HttpError(503, 'The StoryVerse backend is blocked from reaching Groq.');
    }
    throw new HttpError(502, 'Groq did not respond. Try again.');
  }
}

export async function verifyKey(key: string) {
  const response = await request('models', key);
  await response.body?.cancel().catch(() => undefined);
  if ([401, 403].includes(response.status)) throw new HttpError(422, 'Groq rejected this API key or its permissions.');
  if (!response.ok) throw new HttpError(502, 'Groq could not verify this key. Try again.');
}

async function rejection(response: Response) {
  if (response.status === 429) {
    const data = await response.json().catch(() => null) as { error?: { code?: string } } | null;
    const code = data?.error?.code;
    if (code && /quota|credit_balance|spend_limit|usage_limit/.test(code)) {
      return new HttpError(429, 'Groq reports a billing or spending limit for this key. Check your GroqCloud dashboard.');
    }
    return new HttpError(429, 'Groq rate limit reached. Check API Keys for the latest reported limits.');
  }
  await response.body?.cancel().catch(() => undefined);
  if ([401, 403].includes(response.status)) return new HttpError(422, 'Groq rejected this key or its permissions. Review it in API Keys.');
  if (response.status === 404) return new HttpError(502, 'The configured Groq model is unavailable. Check the model settings in backend/.env.');
  return new HttpError(502, 'Groq returned HTTP ' + response.status + ' while processing the request.');
}

export async function provider(body: { model: string } & Record<string, unknown>, owner: string, { keyId, track = true }: { keyId?: string; track?: boolean } = {}) {
  const ring = await AiKeyrings.findById(owner).lean();
  const saved = ring?.keys.filter(entry => entry.provider === 'groq') ?? [];
  const preferred = saved.find(entry => entry.id === (keyId ?? ring?.activeId));
  if (keyId && !preferred) throw new HttpError(404, 'API key not found.');

  // Manual limit checks apply to one specific key. Story requests start with the preferred key.
  const candidates = preferred
    ? (keyId ? [preferred] : [preferred, ...saved.filter(entry => entry.id !== preferred.id)])
    : serverGroqKeys().map(key => ({ key }));
  if (!candidates.length) throw new HttpError(503, 'Set GROQ_API_KEY in backend/.env or add a Groq key in Profile.');
  let lastError: HttpError | undefined;
  let exhaustedLimit = false;
  for (const candidate of candidates) {
    let key: string;
    try {
      key = 'key' in candidate ? candidate.key : unsealKey(candidate.encrypted, owner, candidate.id, candidate.revision);
    } catch (error) {
      if (candidates.length === 1 || !(error instanceof HttpError)) throw error;
      lastError = error;
      continue;
    }
    const response = await request('chat/completions', key, body);
    if (track && !('key' in candidate)) {
      const limits = providerLimits(response.headers, body.model);
      const updates = {
        ...(limits ? { 'keys.$.limits': limits } : {}),
        ...(response.ok && !keyId ? { 'keys.$.lastUsedAt': new Date() } : {}),
      };
      if (response.ok || Object.keys(updates).length) {
        await AiKeyrings.updateOne({ _id: owner, keys: { $elemMatch: { id: candidate.id, revision: candidate.revision } } }, {
          ...(response.ok ? { $inc: { 'keys.$.requests': 1 } } : {}),
          ...(Object.keys(updates).length ? { $set: updates } : {}),
        }).catch(() => console.error('Could not record Groq usage.'));
      }
    }
    if (response.ok) return response;
    const failure = await rejection(response);
    // These responses reject the request before generation. Transport and server errors may follow completion.
    if (candidates.length === 1 || ![401, 403, 429].includes(response.status)) throw failure;
    exhaustedLimit ||= response.status === 429;
    lastError = failure;
  }
  throw new HttpError(exhaustedLimit ? 429 : lastError?.status ?? 503, preferred
    ? 'The saved Groq keys could not complete the request. Review them in API Keys.'
    : 'The configured Groq server keys could not complete the request. Review GROQ_API_KEY in backend/.env.');
}
