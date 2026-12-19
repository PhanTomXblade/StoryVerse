import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { HttpError } from './http.js';
import { Connections, Reactions, Reports, Stories, Users } from './models.js';

export async function blockedOwners(owner: string) {
  const blocks = await Connections.find({ kind: 'block', $or: [{ owner }, { target: owner }] }).lean();
  return [...new Set(blocks.map(block => block.owner === owner ? block.target : block.owner))];
}

export async function canDiscover(owner: string) {
  return { 'content.visibility': 'public', 'content.draft': false, owner: { $nin: await blockedOwners(owner) } };
}

const id = z.string().regex(/^[a-fA-F0-9]{24}$/);
export const community = Router();
community.use(authenticate);

community.get('/creators/:id', async (req, res) => {
  const owner: string = res.locals.owner;
  const target = id.parse(req.params.id);
  const blocked = await blockedOwners(owner);
  if (blocked.includes(target)) throw new HttpError(404, 'Creator not found.');
  const creator = await Users.findById(target);
  if (!creator || creator.preferences?.privateProfile) throw new HttpError(404, 'Creator profile is private or unavailable.');
  const isFollowing = Boolean(await Connections.exists({ kind: 'follow', owner, target }));
  const followers = await Connections.countDocuments({ kind: 'follow', target });
  const stories = await Stories.find({ owner: target, 'content.visibility': 'public', 'content.draft': false }).sort({ updatedAt: -1 }).limit(25);
  res.json({
    id: creator.id, name: creator.name, avatar: creator.avatar, followers, isFollowing,
    stories: stories.map(({ id, content }) => ({ id, title: content.title, cover: content.cover, description: content.description, genre: content.genre, visibility: 'public', draft: false, characters: [] })),
  });
});
community.put('/creators/:id/follow', async (req, res) => {
  const owner: string = res.locals.owner;
  const target = id.parse(req.params.id);
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  if (owner === target || (await blockedOwners(owner)).includes(target)) throw new HttpError(422, 'This creator cannot be followed.');
  if (!await Users.exists({ _id: target, 'preferences.privateProfile': { $ne: true } })) throw new HttpError(404, 'Creator not found.');
  if (active) await Connections.updateOne({ kind: 'follow', owner, target }, { $setOnInsert: { kind: 'follow', owner, target } }, { upsert: true });
  else await Connections.deleteOne({ kind: 'follow', owner, target });
  res.sendStatus(204);
});
community.get('/blocks', async (_req, res) => {
  const connections = await Connections.find({ kind: 'block', owner: res.locals.owner }).lean();
  const people = await Users.find({ _id: { $in: connections.map(item => item.target) } }).select('name');
  res.json(people.map(person => ({ id: person.id, name: person.name })));
});
community.put('/creators/:id/block', async (req, res) => {
  const owner: string = res.locals.owner;
  const target = id.parse(req.params.id);
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  if (owner === target || !await Users.exists({ _id: target })) throw new HttpError(422, 'This creator cannot be blocked.');
  if (active) {
    await Connections.updateOne({ kind: 'block', owner, target }, { $setOnInsert: { kind: 'block', owner, target } }, { upsert: true });
    await Connections.deleteMany({ kind: 'follow', $or: [{ owner, target }, { owner: target, target: owner }] });
  } else await Connections.deleteOne({ kind: 'block', owner, target });
  res.sendStatus(204);
});

async function reactionStory(value: unknown, owner: string) {
  const storyId = id.parse(value);
  if (!await Stories.exists({ _id: storyId, ...await canDiscover(owner) })) throw new HttpError(404, 'Story not found.');
  return storyId;
}
async function reactionStats(storyId: string, owner: string) {
  const [mine, [stats]] = await Promise.all([
    Reactions.findOne({ storyId, owner }).lean(),
    Reactions.aggregate<{ likes: number; rating: number | null; ratings: number }>([
      { $match: { storyId } },
      { $group: { _id: null, likes: { $sum: { $cond: ['$liked', 1, 0] } }, rating: { $avg: '$rating' }, ratings: { $sum: { $cond: [{ $gt: ['$rating', 0] }, 1, 0] } } } },
    ]),
  ]);
  return { likes: stats?.likes ?? 0, rating: stats?.rating ?? null, ratings: stats?.ratings ?? 0, liked: mine?.liked ?? false, myRating: mine?.rating ?? null };
}
community.get('/reactions/:id', async (req, res) => {
  const owner: string = res.locals.owner;
  res.json(await reactionStats(await reactionStory(req.params.id, owner), owner));
});
community.put('/reactions/:id', async (req, res) => {
  const owner: string = res.locals.owner;
  const storyId = await reactionStory(req.params.id, owner);
  const input = z.object({ liked: z.boolean().optional(), rating: z.number().int().min(1).max(5).nullable().optional() }).parse(req.body);
  await Reactions.updateOne({ storyId, owner }, { $set: input, $setOnInsert: { storyId, owner } }, { upsert: true });
  res.json(await reactionStats(storyId, owner));
});

community.get('/moderation/reports', async (_req, res) => {
  const moderators = process.env.STORYVERSE_MODERATORS?.split(',').map(email => email.trim().toLowerCase()) ?? [];
  const user = await Users.findById(res.locals.owner).select('email googleId');
  if (!user?.email || !moderators.includes(user.email) || !user.googleId) throw new HttpError(403, 'Moderator access required.');
  res.json(await Reports.find({ status: 'open' }).sort({ createdAt: 1 }).limit(50));
});
community.patch('/moderation/reports/:id', async (req, res) => {
  const moderators = process.env.STORYVERSE_MODERATORS?.split(',').map(email => email.trim().toLowerCase()) ?? [];
  const user = await Users.findById(res.locals.owner).select('email googleId');
  if (!user?.email || !moderators.includes(user.email) || !user.googleId) throw new HttpError(403, 'Moderator access required.');
  const decision = z.enum(['dismiss', 'unpublish']).parse(req.body.decision);
  const report = await Reports.findOne({ _id: id.parse(req.params.id), status: 'open' });
  if (!report) throw new HttpError(404, 'Report not found.');
  if (decision === 'unpublish') await Stories.updateOne({ _id: report.storyId }, { $set: { 'content.visibility': 'private' } });
  report.status = decision;
  await report.save();
  res.sendStatus(204);
});

