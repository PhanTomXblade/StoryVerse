import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { draftCharacter, moderate } from './ai.js';
import { authenticate } from './auth.js';
import { character, storyInput, type Story } from './domain.js';
import { HttpError } from './http.js';
import { Stories } from './models.js';
import { readable } from './stories.js';

export function withCastIds(story: Story, original?: Story): Story {
  const ids = new Set<string>();
  const allowed = new Set(original?.characters.map(item => item.id).filter(Boolean));
  return { ...story, characters: story.characters.map(item => {
    const id = item.id && allowed.has(item.id) && !ids.has(item.id) ? item.id : randomUUID();
    ids.add(id);
    return { ...item, id };
  }) };
}

export const characters = Router();
characters.use(authenticate);
characters.post('/draft', async (req, res) => {
  const idea = z.string().trim().min(5).max(3000).parse(req.body.idea);
  res.json(await draftCharacter(res.locals.owner, idea));
});
characters.post('/', async (req, res) => {
  const { storyId, ...fields } = z.object({ storyId: z.string() }).loose().parse(req.body);
  const item = character.parse({ ...fields, id: randomUUID() });
  const row = await Stories.findOne({ _id: storyId, owner: res.locals.owner });
  if (!row) throw new HttpError(404, 'Story not found.');
  const original = storyInput.parse(row.content);
  const current = withCastIds(original, original);
  row.content = storyInput.parse({ ...current, characters: [...current.characters, item] });
  if (current.visibility === 'public' && !current.draft) await moderateCharacter(res.locals.owner, item);
  await row.save();
  res.status(201).json({ ...item, storyId });
});
characters.get('/:id', async (req, res) => {
  const owner = res.locals.owner;
  const id = z.uuid().parse(req.params.id);
  const row = await Stories.findOne({ 'content.characters.id': id, ...await readable(owner) });
  const item = (row?.content as Story | undefined)?.characters.find(entry => entry.id === id);
  if (!row || !item) throw new HttpError(404, 'Character not found.');
  const { name, portrait, appearance } = item;
  res.json({ ...(row.owner === owner ? item : { id, name, portrait, appearance }), storyId: row.id });
});
characters.put('/:id', async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const row = await Stories.findOne({ 'content.characters.id': id, owner: res.locals.owner });
  if (!row) throw new HttpError(404, 'Character not found.');
  const item = character.parse({ ...req.body, id });
  const current = storyInput.parse(row.content);
  if (current.visibility === 'public' && !current.draft) await moderateCharacter(res.locals.owner, item);
  row.content = storyInput.parse({ ...current, characters: current.characters.map(entry => entry.id === id ? item : entry) });
  await row.save();
  res.json({ ...item, storyId: row.id });
});
characters.delete('/:id', async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const result = await Stories.updateOne({ 'content.characters.id': id, owner: res.locals.owner }, {
    $pull: { 'content.characters': { id } }, $inc: { __v: 1 },
  });
  if (!result.modifiedCount) throw new HttpError(404, 'Character not found.');
  res.sendStatus(204);
});

async function moderateCharacter(owner: string, item: z.infer<typeof character>) {
  const data = JSON.stringify(item);
  for (const section of data.match(/.{1,9000}/gs) ?? []) await moderate(owner, section);
}

