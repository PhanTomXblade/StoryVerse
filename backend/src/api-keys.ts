import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { HttpError } from './http.js';
import { AiKeyrings } from './models.js';
import { chatModel, keyDigest, provider, sealKey, verifyKey } from './groq.js';
import { groqKeyPattern, serverGroqKeys } from './config.js';

const label = z.string().trim().min(1).max(48);
const apiKey = z.string().trim().max(512).regex(groqKeyPattern, 'Enter a Groq API key.');
const id = z.uuid();

async function keyring(owner: string) {
  const ring = await AiKeyrings.findById(owner).lean();
  const keys = ring?.keys.map(item => ({
    id: item.id, label: item.label, suffix: item.suffix, requests: item.requests, limits: item.limits ?? null, lastUsedAt: item.lastUsedAt ?? null,
    legacy: item.provider !== 'groq',
  })) ?? [];
  const serverKeySuffixes = serverGroqKeys().map(key => key.slice(-4));
  return {
    keys, activeId: keys.some(item => item.id === ring?.activeId && !item.legacy) ? ring?.activeId : null,
    serverKeyAvailable: serverKeySuffixes.length > 0, serverKeySuffix: serverKeySuffixes[0] ?? null, serverKeySuffixes,
  };
}

function encryptedKey(owner: string, keyId: string, value: string) {
  const revision = randomUUID();
  return { provider: 'groq', revision, digest: keyDigest(owner, value), suffix: value.slice(-4), encrypted: sealKey(value, owner, keyId, revision) };
}

export const apiKeys = Router();
apiKeys.use(authenticate, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const peer = req.socket.remoteAddress;
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  if (!req.secure && (!loopback || req.get('x-forwarded-for') || req.get('forwarded'))) {
    throw new HttpError(400, 'Connect to StoryVerse over HTTPS to manage API keys.');
  }
  next();
});
apiKeys.get('/', async (_req, res) => { res.json(await keyring(res.locals.owner)); });
apiKeys.post('/', async (req, res) => {
  const owner = res.locals.owner;
  const input = z.object({ label, apiKey }).parse(req.body);
  const keyId = randomUUID();
  const entry = { id: keyId, label: input.label, ...encryptedKey(owner, keyId, input.apiKey), requests: 0 };
  const ring = await AiKeyrings.findById(owner).lean();
  if (ring?.keys.some(item => item.digest === entry.digest)) throw new HttpError(409, 'This API key is already saved.');
  await verifyKey(input.apiKey);
  await AiKeyrings.updateOne({ _id: owner }, { $setOnInsert: { keys: [], activeId: null } }, { upsert: true });
  const result = await AiKeyrings.updateOne(
    { _id: owner, 'keys.11': { $exists: false }, 'keys.digest': { $ne: entry.digest } },
    { $push: { keys: entry } },
  );
  if (!result.modifiedCount) throw new HttpError(409, 'This key is already saved or you have reached 12 saved keys.');
  if (!ring?.keys.some(item => item.id === ring.activeId && item.provider === 'groq')) {
    await AiKeyrings.updateOne({ _id: owner, activeId: ring?.activeId ?? null, 'keys.id': keyId }, { $set: { activeId: keyId } });
  }
  res.status(201).json(await keyring(owner));
});
apiKeys.put('/active', async (req, res) => {
  const owner = res.locals.owner;
  const { keyId } = z.object({ keyId: id.nullable() }).parse(req.body);
  const result = await AiKeyrings.updateOne(
    { _id: owner, ...(keyId ? { keys: { $elemMatch: { id: keyId, provider: 'groq' } } } : {}) }, { $set: { activeId: keyId } },
  );
  if (keyId && !result.matchedCount) throw new HttpError(404, 'API key not found.');
  res.json(await keyring(owner));
});
apiKeys.patch('/:id', async (req, res) => {
  const owner = res.locals.owner;
  const keyId = id.parse(req.params.id);
  const input = z.object({ label, apiKey: apiKey.optional() }).parse(req.body);
  const ring = await AiKeyrings.findById(owner).lean();
  const old = ring?.keys.find(item => item.id === keyId);
  if (!old) throw new HttpError(404, 'API key not found.');
  const changed = input.apiKey && keyDigest(owner, input.apiKey) !== old.digest;
  const replacement = changed && input.apiKey ? encryptedKey(owner, keyId, input.apiKey) : undefined;
  if (replacement && input.apiKey) {
    if (ring?.keys.some(item => item.id !== keyId && item.digest === replacement.digest)) throw new HttpError(409, 'This API key is already saved.');
    await verifyKey(input.apiKey);
  }
  const result = await AiKeyrings.updateOne({
    _id: owner, keys: { $elemMatch: { id: keyId, revision: old.revision } },
    ...(replacement ? { 'keys.digest': { $ne: replacement.digest } } : {}),
  }, {
    $set: { 'keys.$.label': input.label, ...(replacement ? {
      'keys.$.revision': replacement.revision, 'keys.$.digest': replacement.digest, 'keys.$.suffix': replacement.suffix,
      'keys.$.encrypted': replacement.encrypted, 'keys.$.provider': replacement.provider, 'keys.$.requests': 0,
      'keys.$.limits': null, 'keys.$.lastUsedAt': null,
    } : {}) },
  });
  if (!result.matchedCount) throw new HttpError(409, 'The key list changed. Refresh and try again.');
  res.json(await keyring(owner));
});
apiKeys.post('/:id/limits', async (req, res) => {
  const owner = res.locals.owner;
  const keyId = id.parse(req.params.id);
  const response = await provider({
    model: chatModel(), messages: [{ role: 'user', content: 'Reply with OK.' }], max_completion_tokens: 16,
  }, owner, { keyId });
  await response.json();
  res.json(await keyring(owner));
});
apiKeys.delete('/:id', async (req, res) => {
  const owner = res.locals.owner;
  const keyId = id.parse(req.params.id);
  const result = await AiKeyrings.updateOne({ _id: owner, 'keys.id': keyId }, [{ $set: {
    keys: { $filter: { input: '$keys', as: 'entry', cond: { $ne: ['$$entry.id', keyId] } } },
    activeId: { $cond: [
      { $eq: ['$activeId', keyId] },
      { $let: {
        vars: { next: { $first: { $filter: { input: '$keys', as: 'entry', cond: { $and: [
          { $ne: ['$$entry.id', keyId] }, { $eq: ['$$entry.provider', 'groq'] },
        ] } } } } },
        in: { $ifNull: ['$$next.id', null] },
      } },
      '$activeId',
    ] },
  } }], { updatePipeline: true });
  if (!result.matchedCount) throw new HttpError(404, 'API key not found.');
  res.json(await keyring(owner));
});
