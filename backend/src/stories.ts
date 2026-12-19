import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { draftCharacter, draftStory, moderate } from './ai.js';
import { canDiscover } from './community.js';
import { withCastIds } from './characters.js';
import { storyInput, type Story } from './domain.js';
import { Bookmarks, Connections, Reactions, Reports, Sessions, Stories } from './models.js';
import { HttpError } from './http.js';

export const stories = Router();
stories.use(authenticate);
export const readable = async (owner: string) => ({ $or: [{ owner }, await canDiscover(owner)] });
export function storyView(doc: InstanceType<typeof Stories>, owner: string) {
  const content = doc.content as Story;
  if (doc.owner === owner) return { ...content, id: doc.id, owned: true };
  return {
    id: doc.id, creatorId: doc.owner === 'storyverse-editorial' ? undefined : doc.owner, owned: false, title: content.title, description: content.description,
    genre: content.genre, language: content.language, cover: content.cover, worldName: content.worldName,
    remixable: content.remixable, visibility: 'public', draft: false,
    characters: content.characters.map(({ id, name, portrait, appearance }) => ({ id, name, portrait, appearance })),
  };
}
const idea = z.object({ idea: z.string().trim().min(5).max(3000) });
stories.post('/draft', async (req, res) => { res.json(await draftStory(res.locals.owner, idea.parse(req.body).idea)); });
stories.post('/draft-character', async (req, res) => { res.json(await draftCharacter(res.locals.owner, idea.parse(req.body).idea)); });
stories.get('/', async (req, res) => {
  const owner = res.locals.owner as string;
  const input = z.object({
    scope: z.enum(['discover', 'trending', 'recommended', 'owned', 'saved']).default('discover'), q: z.string().max(100).optional(),
    genre: z.string().max(30).optional(), page: z.coerce.number().int().min(1).max(1000).default(1),
  }).parse(req.query);
  let filter: Record<string, unknown> = await canDiscover(owner);
  if (input.scope === 'owned') filter = { owner };
  if (input.scope === 'saved') {
    const refs = await Bookmarks.find({ owner }).select('storyId').lean();
    filter = { ...await readable(owner), _id: { $in: refs.map(ref => ref.storyId) } };
  }
  if (input.scope === 'recommended') {
    const [follows, latest] = await Promise.all([
      Connections.find({ owner, kind: 'follow' }).select('target').lean(),
      Sessions.find({ owner }).sort({ updatedAt: -1 }).limit(12).select('snapshot.genre').lean(),
    ]);
    const favorites = [...new Set(latest.map(session => (session.snapshot as Story).genre))];
    if (follows.length || favorites.length) filter.$or = [
      { owner: { $in: follows.map(item => item.target) } }, { 'content.genre': { $in: favorites } },
    ];
  }
  const pattern = input.q?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = {
    ...filter, ...(pattern ? { 'content.title': { $regex: pattern, $options: 'i' } } : {}),
    ...(input.genre ? { 'content.genre': input.genre } : {}),
  };
  const skip = (input.page - 1) * 25;
  const rows = input.scope === 'trending' ? (await Stories.aggregate([
    { $match: match },
    { $lookup: {
      from: Reactions.collection.name, let: { storyId: { $toString: '$_id' } },
      pipeline: [{ $match: { $expr: { $eq: ['$storyId', '$$storyId'] }, liked: true } }, { $count: 'likes' }],
      as: 'ranked',
    } },
    { $set: { likes: { $ifNull: [{ $arrayElemAt: ['$ranked.likes', 0] }, 0] } } },
    { $sort: { likes: -1, updatedAt: -1, _id: -1 } }, { $skip: skip }, { $limit: 25 },
  ])).map(row => Stories.hydrate(row)) : await Stories.find(match).sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(25);
  res.json(rows.map(row => storyView(row, owner)));
});
stories.post('/', async (req, res) => {
  const content = withCastIds(storyInput.parse(req.body));
  if (content.visibility === 'public' && !content.draft) {
    for (const section of JSON.stringify(content).match(/.{1,9000}/gs) ?? []) await moderate(res.locals.owner, section);
  }
  const row = await Stories.create({ owner: res.locals.owner, content });
  res.status(201).json(storyView(row, res.locals.owner));
});
stories.get('/:id', async (req, res) => {
  const row = await Stories.findOne({ _id: req.params.id, ...await readable(res.locals.owner) });
  if (!row) throw new HttpError(404, 'Story not found.');
  res.json(storyView(row, res.locals.owner));
});
stories.put('/:id', async (req, res) => {
  const row = await Stories.findOne({ _id: req.params.id, owner: res.locals.owner });
  if (!row) throw new HttpError(404, 'Story not found.');
  const content = withCastIds(storyInput.parse(req.body), storyInput.parse(row.content));
  if (content.visibility === 'public' && !content.draft) {
    for (const section of JSON.stringify(content).match(/.{1,9000}/gs) ?? []) await moderate(res.locals.owner, section);
  }
  row.content = content;
  await row.save();
  res.json(storyView(row, res.locals.owner));
});
stories.delete('/:id', async (req, res) => {
  const row = await Stories.findOneAndDelete({ _id: req.params.id, owner: res.locals.owner });
  if (!row) throw new HttpError(404, 'Story not found.');
  await Promise.all([Bookmarks.deleteMany({ storyId: row.id }), Reactions.deleteMany({ storyId: row.id })]);
  res.sendStatus(204);
});
stories.post('/:id/bookmark', async (req, res) => {
  const owner = res.locals.owner;
  const row = await Stories.findOne({ _id: req.params.id, ...await readable(owner) });
  if (!row) throw new HttpError(404, 'Story not found.');
  await Bookmarks.updateOne({ owner, storyId: row.id }, { $setOnInsert: { owner, storyId: row.id } }, { upsert: true });
  res.sendStatus(204);
});
stories.delete('/:id/bookmark', async (req, res) => {
  await Bookmarks.deleteOne({ owner: res.locals.owner, storyId: req.params.id });
  res.sendStatus(204);
});
stories.post('/:id/report', async (req, res) => {
  const reason = z.string().trim().min(5).max(1000).parse(req.body.reason);
  const row = await Stories.findOne({ _id: req.params.id, ...await canDiscover(res.locals.owner) });
  if (!row) throw new HttpError(404, 'Story not found.');
  await Reports.create({ owner: res.locals.owner, storyId: row.id, reason });
  res.sendStatus(204);
});
stories.post('/:id/remix', async (req, res) => {
  const source = await Stories.findOne({ _id: req.params.id, ...await canDiscover(res.locals.owner), 'content.remixable': true });
  if (!source) throw new HttpError(404, 'This story is unavailable for remixing.');
  const original = storyInput.parse(source.content);
  const content = withCastIds({
    ...original, title: original.title.slice(0, 110) + ' (Remix)', visibility: 'private', draft: true,
    characters: original.characters.map(character => ({ ...character, id: undefined })),
  });
  const row = await Stories.create({ owner: res.locals.owner, content });
  res.status(201).json(storyView(row, res.locals.owner));
});

