import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import mongoose from 'mongoose';

const mongo = process.env.STORYVERSE_TEST_MONGO;
const runLocal = process.env.STORYVERSE_TEST_LOCAL_AI === '1';
const targets = { short: [25, 60], balanced: [70, 160], long: [180, 320] } as const;

test('local LoRA persists all three reply lengths in both modes', {
  skip: !runLocal || !mongo, timeout: 900_000,
}, async () => {
  process.env.MONGODB_URI = mongo;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.STORYVERSE_ACCOUNT_SIGN_IN = 'false';
  process.env.BIND_HOST = '127.0.0.1';
  process.env.PORT = '0';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.ok(!String(input).startsWith('https://api.groq.com/'), 'Local turns must stay offline');
    return realFetch(input, init);
  };
  const { server } = await import('../src/server.js');
  let token = '';
  try {
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const request = async (route: string, method = 'GET', body?: object, streamed = false) => {
      const response = await fetch(`http://127.0.0.1:${address.port}/api${route}`, {
        method,
        headers: {
          Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
          Accept: streamed ? 'application/x-ndjson' : 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const raw = await response.text();
      assert.ok(response.ok, `${method} ${route}: ${response.status} ${raw}`);
      return raw ? (streamed ? raw.trim().split('\n').map(line => JSON.parse(line)) : JSON.parse(raw)) : undefined;
    };
    token = (await request('/auth/guest', 'POST', { deviceKey: randomBytes(32).toString('hex') })).accessToken;
    const story = await request('/stories', 'POST', {
      title: 'The Copper Lantern', genre: 'Mystery', language: 'English',
      setting: 'A ferry office overlooks a fogbound harbor. A copper lantern burns inside.',
      tone: 'Thoughtful and mysterious', objective: 'Find out why the early ferry canceled.',
      characters: [{
        name: 'Sel', age: '38', personality: 'Careful, loyal to ferry passengers, observant.',
        speakingStyle: 'Plainspoken, dry humor, precise facts.', occupation: 'Ferry clerk',
      }],
    });
    const lengths = new Map<string, number>();
    for (const mode of ['story', 'roleplay']) {
      for (const [replyLength, [minimum, maximum]] of Object.entries(targets)) {
        const created = await request('/sessions', 'POST', {
          storyId: story.id, mode, setup: { provider: 'local', replyLength, narrator: true, activeCharacters: ['Sel'] },
        });
        const route = '/sessions/' + created.id;
        const requestId = randomUUID();
        await request(route + '/memories', 'PUT', { text: 'The copper lantern signals that the early ferry was canceled.' });
        const events = await request(route + '/messages', 'POST', {
          requestId, action: 'open', text: '“The lantern is copper tonight. What happened to the early ferry?”',
          ...(mode === 'roleplay' && { speaker: 'Sel' }),
        }, true);
        assert.equal(events.find((event: { error?: string }) => event.error)?.error, undefined, `${mode}/${replyLength}`);
        const turn = events.at(-1).session.state.turns.at(-1);
        const words = (turn.reply.text.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu) ?? []).length;
        console.log(`Local LoRA v1 ${mode}/${replyLength}: ${words} words, ${turn.reply.choices.length} choices`);
        lengths.set(mode + '/' + replyLength, words);
        assert.equal(events.filter((event: { delta?: string }) => event.delta).map((event: { delta: string }) => event.delta).join(''), turn.reply.text);
        assert.equal(turn.requestId, requestId);
        assert.equal(turn.reply.choices.length, mode === 'story' ? 3 : 0);
        if (mode === 'roleplay') assert.equal(turn.reply.speaker, 'Sel');
        const saved = await request(route);
        assert.equal(saved.setup.provider, 'local');
        assert.equal(saved.setup.replyLength, replyLength);
        assert.equal(saved.state.turns[0].reply.text, turn.reply.text);
        if (replyLength === 'long') {
          const switched = await request(route + '/switch-mode', 'POST', {
            mode: mode === 'story' ? 'roleplay' : 'story', setup: { name: 'Reader' },
          });
          assert.equal(switched.setup.provider, 'local');
        }
        assert.ok(words >= minimum && words <= maximum, `${mode}/${replyLength}: ${words} outside ${minimum}–${maximum}`);
      }
    }
    assert.equal(lengths.size, 6);
  } finally {
    const address = server.address();
    if (token && address && typeof address !== 'string') {
      await realFetch(`http://127.0.0.1:${address.port}/api/auth/me`, {
        method: 'DELETE', headers: { Authorization: 'Bearer ' + token },
      });
    }
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await mongoose.disconnect();
    globalThis.fetch = realFetch;
  }
});
