import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import mongoose from 'mongoose';

const mongo = process.env.STORYVERSE_TEST_MONGO;
test('authenticated API persists streamed story and roleplay turns in one MongoDB session', { skip: !mongo }, async () => {
  process.env.MONGODB_URI = mongo;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.PORT = '0';
  process.env.STORYVERSE_ACCOUNT_SIGN_IN = 'true';
  delete process.env.GROQ_API_KEY;
  const configDirectory = await mkdtemp(join(tmpdir(), 'storyverse-test-'));
  const envPath = join(configDirectory, '.env');
  process.env.DOTENV_CONFIG_PATH = envPath;
  const firstServerKey = 'gsk_storyverse_server_fixture_1111';
  const rotatedServerKey = 'gsk_storyverse_server_fixture_2222';
  await writeFile(envPath, 'OPENAI_API_KEY=' + firstServerKey + '\n');
  process.env.GOOGLE_PLAY_SUBSCRIPTION_ID = '';
  process.env.GOOGLE_PLAY_IMAGE_PACK_ID = 'storyverse_test_pack';
  process.env.GOOGLE_PLAY_IMAGE_PACK_CREDITS = '10';
  process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL = 'fixture@example.test';
  process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const realFetch = globalThis.fetch;
  const seen: { context: { setup: { replyLength: string } }; instructions: string }[] = [];
  let blockGroqConnection = false;
  const providerKeys: (string | null)[] = [];
  const keyFailures = new Map<string, number>();
  const limitHeaders = {
    'x-ratelimit-limit-requests': '60', 'x-ratelimit-remaining-requests': '59', 'x-ratelimit-reset-requests': '1s',
    'x-ratelimit-limit-tokens': '150000', 'x-ratelimit-remaining-tokens': '149984',
  };
  let consumed = false;
  let playAccount = '';
  globalThis.fetch = async (request, init) => {
    const url = String(request);
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'fixture', expires_in: 3600 });
    if (url.startsWith('https://androidpublisher.googleapis.com/')) {
      if (url.endsWith(':consume')) {
        consumed = true;
        return new Response(null, { status: 204 });
      }
      return Response.json({ obfuscatedExternalAccountId: playAccount, productId: 'storyverse_test_pack', purchaseState: 0, consumptionState: consumed ? 1 : 0 });
    }
    if (!url.startsWith('https://api.groq.com/openai/v1/')) return realFetch(request, init);
    if (blockGroqConnection) {
      throw new TypeError('Fetch failed.', { cause: { code: 'EACCES' } });
    }
    const authorization = new Headers(init?.headers).get('authorization');
    if (url.endsWith('/models')) return authorization?.includes('invalid-fixture')
      ? Response.json({}, { status: 401 }) : Response.json({ data: [] });
    const requestBody = JSON.parse(String(init?.body));
    if (requestBody.model === 'openai/gpt-oss-safeguard-20b') {
      const flagged = JSON.parse(requestBody.messages[1].content).content === 'fixture-disallowed';
      return Response.json({ choices: [{ message: { content: JSON.stringify({ flagged }) } }] });
    }
    providerKeys.push(authorization);
    const failure = keyFailures.get(authorization ?? '');
    if (failure) return Response.json({ error: { code: 'fixture_error' } }, { status: failure, headers: limitHeaders });
    if (requestBody.max_completion_tokens === 16) return Response.json({ choices: [] }, { headers: limitHeaders });
    const context = JSON.parse(requestBody.messages[1].content);
    seen.push({ context, instructions: requestBody.messages[0].content });
    const reply = JSON.stringify({
      text: context.mode === 'roleplay' ? 'The gate key is yours.' : 'Footsteps echo in the archive.',
      speaker: context.mode === 'roleplay' ? 'Aria' : '',
      scene: 'The Archive', choices: context.mode === 'roleplay' ? [] : ['Take the stairs.'],
      event: 'Entered the Archive', ending: null, chapterAdvanced: Boolean(context.text && context.mode === 'story'),
      facts: context.mode === 'roleplay' ? ['Aria gave you the key.'] : [], deltas: [],
    });
    if (!requestBody.stream) return Response.json({ choices: [{ message: { content: reply } }] }, { headers: limitHeaders });
    const parts = reply.match(/.{1,11}/g) ?? [];
    return new Response(parts.map(part => 'data: ' + JSON.stringify({ choices: [{ delta: { content: part } }] }) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: limitHeaders });
  };
  const { server } = await import('../src/server.js');
  const { AiKeyrings, Sessions } = await import('../src/models.js');
  let token = '';
  let storyId = '';
  let sessionId = '';
  let otherToken = '';
  try {
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const request = async (path: string, method = 'GET', data?: object, authorization = token, stream = false) => {
      const response = await fetch('http://127.0.0.1:' + address.port + '/api' + path, {
        method, headers: { Authorization: 'Bearer ' + authorization, 'Content-Type': 'application/json', Accept: stream ? 'application/x-ndjson' : 'application/json' },
        body: data ? JSON.stringify(data) : undefined,
      });
      const payload = await response.text();
      return { status: response.status, data: payload ? (stream ? payload.trim().split('\n').map(line => JSON.parse(line)) : JSON.parse(payload)) : undefined };
    };
    const identifier = randomUUID();
    const credentials = { email: identifier + '@example.test', name: 'Reader', password: 'a-local-test-password' };
    const registered = await request('/auth/register', 'POST', credentials, '');
    assert.equal(registered.status, 201);
    token = registered.data.accessToken;
    const refreshed = await request('/auth/refresh', 'POST', { refreshToken: registered.data.refreshToken }, '');
    assert.equal(refreshed.status, 200);
    token = refreshed.data.accessToken;
    assert.equal((await request('/auth/refresh', 'POST', { refreshToken: registered.data.refreshToken }, '')).status, 401);
    const initialKeyring = await request('/api-keys');
    assert.equal(initialKeyring.data.serverKeyAvailable, true);
    assert.equal(initialKeyring.data.serverKeySuffix, '1111');
    assert.ok(!JSON.stringify(initialKeyring).includes(firstServerKey));
    const legacyId = randomUUID();
    await AiKeyrings.create({
      _id: registered.data.user.id, activeId: legacyId,
      keys: [{ id: legacyId, label: 'Previous key', suffix: '0000', digest: 'legacy-fixture', revision: 'legacy-fixture', encrypted: 'legacy-fixture' }],
    });
    const legacy = await request('/api-keys');
    assert.equal(legacy.data.activeId, null);
    assert.equal(legacy.data.keys[0].legacy, true);
    assert.equal((await request('/api-keys/active', 'PUT', { keyId: legacyId })).status, 404);
    const personalKey = 'gsk_storyverse_first_fixture_1234';
    const nextKey = 'gsk_storyverse_next_fixture_5678';
    assert.equal((await request('/api-keys', 'POST', { label: 'Wrong provider', apiKey: 'sk-storyverse-other-provider' })).status, 422);
    assert.equal((await request('/api-keys', 'POST', { label: 'Bad key', apiKey: 'gsk_storyverse_invalid-fixture' })).status, 422);
    const savedKey = await request('/api-keys', 'POST', { label: 'Writing project', apiKey: personalKey });
    assert.equal(savedKey.status, 201);
    const keyId = savedKey.data.activeId;
    assert.equal(savedKey.data.keys.find((item: { id: string }) => item.id === keyId).suffix, '1234');
    assert.ok(!JSON.stringify(savedKey).includes(personalKey));
    const storedRing = await mongoose.connection.db?.collection('aikeyrings').findOne({ _id: registered.data.user.id });
    assert.ok(storedRing?.keys.find((item: { id: string }) => item.id === keyId).encrypted);
    assert.ok(!JSON.stringify(storedRing).includes(personalKey));
    assert.equal((await request('/api-keys', 'POST', { label: 'Duplicate', apiKey: personalKey })).status, 409);
    const plans = await request('/subscriptions/plans');
    playAccount = plans.data.accountId;
    const bought = await request('/subscriptions/credits/verify', 'POST', { purchaseToken: 'fixture-google-play-order' });
    assert.equal(bought.status, 200);
    assert.equal(bought.data.imageCredits, 15);
    const repeated = await request('/subscriptions/credits/verify', 'POST', { purchaseToken: 'fixture-google-play-order' });
    assert.equal(repeated.data.imageCredits, 15);
    const created = await request('/stories', 'POST', {
      title: 'The Archive', genre: 'Mystery', draft: false, characters: [{ name: 'Aria', personality: 'Reserved' }],
    });
    assert.equal(created.status, 201);
    assert.equal((await request('/stories/draft', 'POST', { idea: 'fixture-disallowed' })).status, 422);
    assert.equal((await request('/images/generate', 'POST', { prompt: 'A test image.' })).status, 501);
    storyId = created.data.id;
    const started = await request('/sessions', 'POST', { storyId, mode: 'story' });
    assert.equal(started.status, 201);
    assert.equal(started.data.setup.replyLength, 'balanced');
    sessionId = started.data.id;
    await Sessions.updateOne({ _id: sessionId }, { $unset: { 'setup.replyLength': 1 } });
    const base = '/sessions/' + sessionId;
    const opening = { requestId: randomUUID(), action: 'open', text: 'I enter the archive quietly.' };
    blockGroqConnection = true;
    const blockedTurn = await request(base + '/messages', 'POST', opening);
    assert.equal(blockedTurn.status, 503);
    assert.match(blockedTurn.data.error, /backend is blocked from reaching Groq/);
    blockGroqConnection = false;
    const turn = await request(base + '/messages', 'POST', opening, token, true);
    assert.equal(turn.status, 200);
    assert.equal(turn.data.filter((part: { delta?: string }) => part.delta).map((part: { delta: string }) => part.delta).join(''), 'Footsteps echo in the archive.');
    assert.equal(turn.data.at(-1).session.state.turns.length, 1);
    assert.equal(turn.data.at(-1).session.state.turns[0].text, opening.text);
    assert.equal(turn.data.at(-1).session.setup.replyLength, 'balanced');
    assert.match(seen.at(-1)!.instructions, /70–160 words/);
    assert.equal(providerKeys.at(-1), 'Bearer ' + personalKey);
    const reported = await request('/api-keys');
    const reportedKey = reported.data.keys.find((item: { id: string }) => item.id === keyId);
    assert.equal(reportedKey.limits.requests.remaining, 59);
    assert.equal(reportedKey.requests, 1);
    await request(base + '/messages', 'POST', opening);
    assert.equal(seen.length, 1);
    const customChoice = 'I look under the desk.';
    const writtenTurn = await request(base + '/messages', 'POST', { requestId: randomUUID(), action: 'respond', text: customChoice });
    assert.equal(writtenTurn.status, 200);
    assert.equal(writtenTurn.data.state.turns.at(-1).text, customChoice);
    assert.deepEqual(writtenTurn.data.state.choices, ['Take the stairs.']);
    assert.equal((await request(base + '/switch-mode', 'POST', { mode: 'roleplay', setup: { name: 'The Heir', activeCharacters: ['Aria'], replyLength: 'short' } })).status, 200);
    assert.equal((await request(base + '/messages', 'POST', { requestId: randomUUID(), action: 'continue', text: 'May I have the key?', speaker: 'Aria' })).status, 200);
    assert.equal(seen.at(-1)!.context.setup.replyLength, 'short');
    assert.match(seen.at(-1)!.instructions, /25–60 words/);
    const switched = await request(base + '/switch-mode', 'POST', { mode: 'story', setup: { name: 'The Heir', activeCharacters: ['Aria'] } });
    assert.equal(switched.status, 200);
    assert.equal(switched.data.setup.replyLength, 'short');
    const lengthSaved = await request(base + '/switch-mode', 'POST', { mode: 'story', setup: { ...switched.data.setup, replyLength: 'long' } });
    assert.equal(lengthSaved.status, 200);
    assert.equal((await request(base + '/messages', 'POST', { requestId: randomUUID(), action: 'continue' })).status, 200);
    assert.match(seen.at(-1)!.instructions, /180–320 words/);
    const resumed = await request(base);
    assert.equal(resumed.data.id, sessionId);
    assert.equal(resumed.data.setup.replyLength, 'long');
    assert.deepEqual(resumed.data.state.turns.map((item: { mode: string }) => item.mode), ['story', 'story', 'roleplay', 'story']);
    assert.ok(JSON.stringify(seen.at(-1)).includes('May I have the key?'));
    const memories = await request(base + '/memories', 'PUT', { original: 'Aria gave you the key.', text: '' });
    assert.deepEqual(memories.data.memories, []);
    const outsider = await request('/auth/register', 'POST', { ...credentials, email: 'other-' + credentials.email }, '');
    otherToken = outsider.data.accessToken;
    assert.equal((await request('/api-keys/' + keyId + '/limits', 'POST', undefined, otherToken)).status, 404);
    const backupKey = 'gsk_storyverse_other_fixture_9999';
    const second = await request('/api-keys', 'POST', { label: 'Second project', apiKey: backupKey });
    assert.equal(second.status, 201);
    assert.equal(second.data.activeId, keyId);
    const backupId = second.data.keys.find((item: { suffix: string }) => item.suffix === '9999').id;
    const primaryHeader = 'Bearer ' + personalKey;
    const backupHeader = 'Bearer ' + backupKey;
    const regenerate = () => request(base + '/messages', 'POST', { requestId: randomUUID(), action: 'regenerate' });
    for (const rejectedStatus of [401, 429]) {
      keyFailures.set(primaryHeader, rejectedStatus);
      const beforeFallback = providerKeys.length;
      assert.equal((await regenerate()).status, 200);
      assert.deepEqual(providerKeys.slice(beforeFallback), [primaryHeader, backupHeader]);
    }
    const usage = await request('/api-keys');
    assert.equal(usage.data.activeId, keyId);
    assert.equal(usage.data.keys.find((item: { id: string }) => item.id === backupId).requests, 2);
    assert.ok(usage.data.keys.find((item: { id: string }) => item.id === backupId).lastUsedAt);
    const beforeCheck = providerKeys.length;
    assert.equal((await request('/api-keys/' + keyId + '/limits', 'POST')).status, 429);
    assert.deepEqual(providerKeys.slice(beforeCheck), [primaryHeader]);
    keyFailures.set(backupHeader, 401);
    const beforeExhausted = providerKeys.length;
    assert.equal((await regenerate()).status, 429);
    assert.deepEqual(providerKeys.slice(beforeExhausted), [primaryHeader, backupHeader]);
    keyFailures.set(primaryHeader, 500);
    const beforeOutage = providerKeys.length;
    assert.equal((await regenerate()).status, 502);
    assert.deepEqual(providerKeys.slice(beforeOutage), [primaryHeader]);
    keyFailures.clear();
    const edited = await request('/api-keys/' + keyId, 'PATCH', { label: 'Rotated writing key', apiKey: nextKey });
    assert.equal(edited.status, 200);
    const rotated = edited.data.keys.find((item: { id: string }) => item.id === keyId);
    assert.equal(rotated.suffix, '5678');
    assert.equal(rotated.limits, null);
    assert.equal(rotated.requests, 0);
    const checked = await request('/api-keys/' + keyId + '/limits', 'POST');
    assert.equal(checked.status, 200);
    assert.equal(checked.data.keys.find((item: { id: string }) => item.id === keyId).limits.tokens.limit, 150000);
    assert.equal(providerKeys.at(-1), 'Bearer ' + nextKey);
    const deleted = await request('/api-keys/' + keyId, 'DELETE');
    assert.equal(deleted.status, 200);
    assert.equal(deleted.data.activeId, backupId);
    assert.equal((await request('/api-keys/active', 'PUT', { keyId: null })).data.activeId, null);
    assert.equal((await request(base + '/messages', 'POST', { requestId: randomUUID(), action: 'regenerate' })).status, 200);
    assert.equal(providerKeys.at(-1), 'Bearer ' + firstServerKey);
    await writeFile(envPath, 'GROQ_API_KEY=' + firstServerKey + ' || ' + rotatedServerKey + ' || ' + firstServerKey + '\n');
    const serverPool = await request('/api-keys');
    assert.deepEqual(serverPool.data.serverKeySuffixes, ['1111', '2222']);
    assert.ok(!JSON.stringify(serverPool).includes(rotatedServerKey));
    keyFailures.set('Bearer ' + firstServerKey, 429);
    const beforeServerFallback = providerKeys.length;
    assert.equal((await regenerate()).status, 200);
    assert.deepEqual(providerKeys.slice(beforeServerFallback), ['Bearer ' + firstServerKey, 'Bearer ' + rotatedServerKey]);
    keyFailures.clear();
    await writeFile(envPath, 'GROQ_API_KEY=' + rotatedServerKey + '\n');
    const afterRotation = await request('/api-keys');
    assert.equal(afterRotation.data.serverKeySuffix, '2222');
    assert.ok(!JSON.stringify(afterRotation).includes(rotatedServerKey));
    assert.equal((await request(base + '/messages', 'POST', { requestId: randomUUID(), action: 'regenerate' })).status, 200);
    assert.equal(providerKeys.at(-1), 'Bearer ' + rotatedServerKey);
    await writeFile(envPath, 'GROQ_API_KEY=\n');
    assert.equal((await request('/api-keys')).data.serverKeyAvailable, false);
    await writeFile(envPath, 'GROQ_API_KEY=' + rotatedServerKey + '\n');
    assert.equal((await request(base, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await request('/stories/' + storyId, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await request('/stories/' + storyId, 'PUT', { title: 'The Archive', draft: false, visibility: 'public' })).status, 200);
    const reactions = await request('/community/reactions/' + storyId, 'PUT', { liked: true, rating: 4 }, otherToken);
    assert.equal(reactions.status, 200);
    assert.equal(reactions.data.likes, 1);
    assert.equal(reactions.data.rating, 4);
    const trending = await request('/stories?scope=trending', 'GET', undefined, otherToken);
    assert.equal(trending.data[0].id, storyId);
    assert.equal((await request('/community/creators/' + registered.data.user.id + '/block', 'PUT', { active: true }, otherToken)).status, 204);
    assert.equal((await request('/stories/' + storyId, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await request('/auth/me', 'DELETE', undefined, otherToken)).status, 204);
    otherToken = '';
    assert.equal((await request('/auth/me', 'DELETE')).status, 204);
    token = '';
    process.env.STORYVERSE_ACCOUNT_SIGN_IN = 'false';
    assert.equal((await request('/auth/login', 'POST', credentials)).status, 404);
    assert.equal((await request('/auth/register', 'POST', credentials)).status, 404);
    const deviceKey = randomBytes(32).toString('hex');
    const guest = await request('/auth/guest', 'POST', { deviceKey });
    assert.equal(guest.status, 200);
    assert.equal(guest.data.user.guest, true);
    assert.equal(guest.data.user.email, null);
    token = guest.data.accessToken;
    const draft = await request('/stories', 'POST', { title: 'My guest draft' });
    assert.equal(draft.status, 201);
    const resumedGuest = await request('/auth/guest', 'POST', { deviceKey });
    assert.equal(resumedGuest.data.user.id, guest.data.user.id);
    token = resumedGuest.data.accessToken;
    assert.equal((await request('/stories/' + draft.data.id)).status, 200);
    const otherGuest = await request('/auth/guest', 'POST', { deviceKey: randomBytes(32).toString('hex') });
    otherToken = otherGuest.data.accessToken;
    assert.equal((await request('/stories/' + draft.data.id, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await request('/auth/me', 'DELETE', undefined, otherToken)).status, 204);
    otherToken = '';
    assert.equal((await request('/auth/me', 'DELETE')).status, 204);
    token = '';
  } finally {
    const address = server.address();
    if (address && typeof address !== 'string') {
      await Promise.allSettled([token, otherToken].filter(Boolean).map(access => fetch('http://127.0.0.1:' + address.port + '/api/auth/me', { method: 'DELETE', headers: { Authorization: 'Bearer ' + access } })));
    }
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await mongoose.disconnect();
    await unlink(envPath);
    await rmdir(configDirectory);
    globalThis.fetch = realFetch;
  }
});

