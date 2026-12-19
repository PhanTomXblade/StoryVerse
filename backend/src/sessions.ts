import { Router, type Response } from 'express';
import { z } from 'zod';
import { generateTurn, summarize } from './ai.js';
import { authenticate } from './auth.js';
import { reserveTurn } from './billing.js';
import { notifyTurn } from './notifications.js';
import { generationProvider, mode, progress, replyLength, representativeMemory, setup, storyInput, turnInput, type Story, type Turn, type Mode } from './domain.js';
import { HttpError } from './http.js';
import { Images, Sessions, Stories } from './models.js';
import { readable } from './stories.js';

type Session = InstanceType<typeof Sessions>;
const brief = (row: Session) => {
  const story = row.snapshot as Story;
  const turns = row.turns as Turn[];
  const { chapter, scene, ending } = progress(turns, row.summary, []);
  return { id: row.id, storyId: row.storyId, title: story.title, genre: story.genre, cover: story.cover, mode: row.mode, scene, chapter, ending, updatedAt: row.updatedAt, hasRoleplay: row.mode === 'roleplay' || turns.some(turn => turn.mode === 'roleplay') };
};
function view(row: Session) {
  const story = row.snapshot as Story;
  const state = progress(row.turns as Turn[], row.summary, story.characters.map(character => character.name));
  return {
    ...brief(row), setup: setup.parse(row.setup), characters: story.characters.map(({ name, portrait }) => ({ name, portrait })),
    state: { ...state, turns: state.turns.map(turn => {
      const { facts: _facts, ...reply } = turn.reply;
      return { ...turn, reply };
    }) },
    memories: [...new Set([...row.memories, ...state.turns.flatMap(turn => turn.reply.facts)])].filter(fact => !row.deletedMemories.includes(fact)),
  };
}
async function session(id: unknown, owner: string) {
  const row = await Sessions.findOne({ _id: id, owner });
  if (!row) throw new HttpError(404, 'Session not found.');
  return row;
}

export const sessions = Router();
sessions.use(authenticate);
sessions.get('/', async (req, res) => {
  const page = z.coerce.number().int().min(1).max(1000).default(1).parse(req.query.page);
  const rows = await Sessions.find({ owner: res.locals.owner }).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * 25).limit(25);
  res.json(rows.map(brief));
});
sessions.post('/', async (req, res) => {
  const input = z.object({ storyId: z.string(), mode, setup: setup.default(setup.parse({})) }).parse(req.body);
  const owner = res.locals.owner;
  const story = await Stories.findOne({ _id: input.storyId, ...await readable(owner) });
  if (!story) throw new HttpError(404, 'Story not found.');
  const snapshot = storyInput.parse(story.content);
  if (input.setup.activeCharacters.some(name => !snapshot.characters.some(character => character.name === name))) throw new HttpError(422, 'Choose characters from this story.');
  const row = await Sessions.create({ ...input, owner, snapshot });
  res.status(201).json(view(row));
});
sessions.get('/:id', async (req, res) => { res.json(view(await session(req.params.id, res.locals.owner))); });
sessions.delete('/:id', async (req, res) => { await (await session(req.params.id, res.locals.owner)).deleteOne(); res.sendStatus(204); });
sessions.post('/:id/switch-mode', async (req, res) => {
  const input = z.object({
    mode, setup: setup.extend({ replyLength: replyLength.optional(), provider: generationProvider.optional() }).optional(),
  }).parse(req.body);
  const row = await session(req.params.id, res.locals.owner);
  row.mode = input.mode;
  if (input.setup) {
    const story = row.snapshot as Story;
    if (input.setup.activeCharacters.some(name => !story.characters.some(character => character.name === name))) throw new HttpError(422, 'Choose characters from this story.');
    const previous = setup.parse(row.setup);
    row.setup = {
      ...input.setup,
      replyLength: input.setup.replyLength ?? previous.replyLength,
      provider: input.setup.provider ?? previous.provider,
    };
  }
  await row.save();
  res.json(view(row));
});
sessions.get('/:id/messages', async (req, res) => { res.json(view(await session(req.params.id, res.locals.owner)).state.turns); });
sessions.get('/:id/memories', async (req, res) => { res.json(view(await session(req.params.id, res.locals.owner)).memories); });
sessions.put('/:id/memories', async (req, res) => {
  const input = z.object({ original: z.string().trim().min(1).max(500).optional(), text: z.string().trim().max(500) }).parse(req.body);
  const row = await session(req.params.id, res.locals.owner);
  if (input.original && !view(row).memories.includes(input.original)) throw new HttpError(404, 'Memory not found.');
  if (input.original) {
    row.deletedMemories = [...new Set([...row.deletedMemories, input.original])];
    row.memories = row.memories.filter(fact => fact !== input.original);
    row.summary = '';
    row.summarized = Math.max(0, row.turns.length - 10);
  }
  if (input.text) {
    row.memories = [...new Set([...row.memories, input.text])];
    row.deletedMemories = row.deletedMemories.filter(fact => fact !== input.text);
  }
  await row.save();
  res.json(view(row));
});

async function runTurn(row: Session, body: unknown, res: Response, streaming: boolean, expected?: Mode) {
  const input = turnInput.parse(body);
  if (expected && row.mode !== expected) throw new HttpError(409, 'Switch to the requested mode first.');
  const story = row.snapshot as Story;
  const sessionSetup = setup.parse(row.setup);
  const turns = [...row.turns] as Turn[];
  const send = (data: object) => { if (!res.destroyed) res.write(JSON.stringify(data) + '\n'); };
  if (streaming) {
    res.set('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.set('Cache-Control', 'no-store, no-transform');
    res.set('X-Accel-Buffering', 'no');
  }
  const finish = () => {
    if (streaming) { send({ session: view(row) }); res.end(); }
    else res.json(view(row));
  };
  if (turns.some(turn => turn.requestId === input.requestId)) { finish(); return; }
  let text = input.text;
  let image = input.image;
  if (input.action === 'edit' || input.action === 'regenerate') {
    const last = turns.at(-1);
    if (!last || last.mode !== row.mode) throw new HttpError(409, 'There is no response in this mode to replace.');
    turns.pop();
    if (input.action === 'regenerate') text = last.text;
    image ||= last.image;
  } else {
    if (turns.length >= 240) throw new HttpError(409, 'This session reached its turn limit.');
    if (input.action === 'open' && turns.length) throw new HttpError(409, 'This session has already started.');
    if (input.action === 'continue' && turns.at(-1)?.mode === row.mode) throw new HttpError(409, 'Choose how to continue this scene.');
  }
  if (input.action === 'respond' && !text && !image) throw new HttpError(422, 'Enter a message or select a choice.');
  if (input.action === 'edit' && !text) throw new HttpError(422, 'Enter your revised message.');
  if (image && sessionSetup.provider === 'local') throw new HttpError(422, 'Switch to Groq in Setup to use an image in this turn.');
  if (image && !await Images.exists({ owner: row.owner, url: image })) throw new HttpError(422, 'Select an image you uploaded or generated.');
  if (input.speaker && (!story.characters.some(character => character.name === input.speaker) ||
    (sessionSetup.activeCharacters.length && !sessionSetup.activeCharacters.includes(input.speaker)))) throw new HttpError(422, 'Choose an active character.');
  const { turns: _, ...state } = progress(turns, row.summary, story.characters.map(character => character.name));
  if (state.ending && row.mode === 'story' && !['regenerate', 'edit'].includes(input.action)) throw new HttpError(409, 'This story has reached an ending.');
  const refund = await reserveTurn(row.owner);
  if (streaming) res.flushHeaders();
  try {
    const scrub = (text: string) => row.deletedMemories.reduce((value, fact) => value.replaceAll(fact, '[removed]'), text);
    const recent = turns.slice(-10).map(turn => ({
      ...turn, text: scrub(turn.text), reply: { ...turn.reply, text: scrub(turn.reply.text), facts: [] },
    }));
    const reply = await generateTurn(row.owner, {
      mode: mode.parse(row.mode), story, setup: sessionSetup, state, recent, text, speaker: input.speaker, action: input.action,
      image, memories: representativeMemory(turns, row.memories, row.deletedMemories, text + ' ' + state.scene),
      journal: turns.filter(turn => turn.reply.event).slice(-18).map(turn => scrub(turn.reply.event)),
    }, streaming ? delta => send({ delta }) : undefined);
    const next = [...turns, { requestId: input.requestId, mode: mode.parse(row.mode), text, image, reply, time: new Date().toISOString() }];
    const cutoff = Math.max(0, next.length - 10);
    if (sessionSetup.provider === 'groq' && cutoff - row.summarized >= 8) {
      const older = next.slice(row.summarized, cutoff).map(turn => ({
        ...turn, text: scrub(turn.text), reply: { ...turn.reply, text: scrub(turn.reply.text), event: scrub(turn.reply.event), facts: [] },
      }));
      try { row.summary = await summarize(row.owner, row.summary, older); row.summarized = cutoff; }
      catch (error) { if (!(error instanceof HttpError)) throw error; }
    }
    row.turns = next;
    await row.save();
    finish();
    if (res.req.body?.notify === true) void notifyTurn(row.owner, row.id).catch(() => console.error('Push delivery failed.'));
  } catch (error) {
    await refund().catch(() => console.error('AI quota refund failed.'));
    if (!streaming) throw error;
    send({ error: error instanceof HttpError ? error.message : 'The turn could not be saved. Reload and try again.' });
    res.end();
  }
}

sessions.post('/:id/messages', async (req, res) => {
  await runTurn(await session(req.params.id, res.locals.owner), req.body, res, req.accepts(['application/json', 'application/x-ndjson']) === 'application/x-ndjson');
});

export const ai = Router();
ai.use(authenticate);
ai.post(['/story', '/roleplay', '/regenerate'], async (req, res) => {
  const id = z.string().parse(req.body.sessionId);
  const expected = req.path === '/regenerate' ? undefined : mode.parse(req.path.slice(1));
  await runTurn(await session(id, res.locals.owner), { ...req.body, ...(expected ? {} : { action: 'regenerate' }) }, res, false, expected);
});

