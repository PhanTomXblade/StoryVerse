import { Router, type RequestHandler } from 'express';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { AiKeyrings, Bookmarks, Connections, Images, NotificationDevices, Reactions, Reports, Sessions, Stories, Subscriptions, Tokens, Usage, Users } from './models.js';
import { HttpError } from './http.js';

const issuer = 'storyverse';
const audience = 'storyverse-android';
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const key = () => new TextEncoder().encode(process.env.JWT_SECRET);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const email = z.email().max(254).transform(value => value.toLowerCase());
const password = z.string().min(10).max(128);
const saltAndHash = (value: string, salt = randomBytes(16).toString('hex')) => salt + ':' + scryptSync(value, salt, 64).toString('hex');
const accountsEnabled = () => process.env.STORYVERSE_ACCOUNT_SIGN_IN === 'true';

export const authenticate: RequestHandler = async (req, res, next) => {
  const token = req.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new HttpError(401, accountsEnabled() ? 'Sign in to continue.' : 'Connect to StoryVerse to continue.');
  let payload;
  try { ({ payload } = await jwtVerify(token, key(), { issuer, audience, algorithms: ['HS256'] })); }
  catch { throw new HttpError(401, 'Your session has expired.'); }
  if (!payload.sub || !await Users.exists({ _id: payload.sub })) throw new HttpError(401, 'Your StoryVerse session is unavailable.');
  res.locals.owner = payload.sub;
  next();
};

function profile(user: InstanceType<typeof Users>) {
  return { id: user.id, name: user.name, email: user.guest ? null : user.email, guest: user.guest, avatar: user.avatar, imageCredits: user.imageCredits, preferences: user.preferences };
}

async function issue(user: InstanceType<typeof Users>, family = randomUUID()) {
  const refreshToken = randomBytes(48).toString('base64url');
  await Tokens.create({ owner: user.id, hash: hash(refreshToken), family, expiresAt: new Date(Date.now() + 30 * 86400000) });
  const accessToken = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setIssuer(issuer).setAudience(audience)
    .setSubject(user.id).setIssuedAt().setExpirationTime('15m').sign(key());
  return { accessToken, refreshToken, user: profile(user) };
}

export const auth = Router();
const accountOnly: RequestHandler = (_req, _res, next) => {
  if (!accountsEnabled()) throw new HttpError(404, 'Account sign-in is disabled.');
  next();
};

auth.post('/guest', async (req, res) => {
  if (accountsEnabled()) throw new HttpError(404, 'Guest access is disabled.');
  const { deviceKey } = z.object({ deviceKey: z.string().regex(/^[a-f0-9]{64}$/) }).parse(req.body);
  const user = await Users.findOneAndUpdate({ guestHash: hash(deviceKey) }, { $setOnInsert: {
    name: 'Guest', email: randomUUID() + '@guest.storyverse.invalid', guest: true,
  } }, { upsert: true, returnDocument: 'after' });
  res.set('Cache-Control', 'no-store');
  res.json(await issue(user));
});
auth.post('/register', accountOnly, async (req, res) => {
  const input = z.object({ email, password, name: z.string().trim().min(1).max(60) }).parse(req.body);
  const user = await Users.create({ ...input, password: saltAndHash(input.password) });
  res.status(201).json(await issue(user));
});
auth.post('/login', accountOnly, async (req, res) => {
  const input = z.object({ email, password: z.string().min(1).max(128) }).parse(req.body);
  const user = await Users.findOne({ email: input.email });
  const stored = user?.password || saltAndHash('unused login credential');
  const attempt = saltAndHash(input.password, stored.split(':')[0]);
  if (!timingSafeEqual(Buffer.from(attempt), Buffer.from(stored)) || !user?.password) throw new HttpError(401, 'Email or password is incorrect.');
  res.json(await issue(user));
});
auth.post('/google', accountOnly, async (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new HttpError(503, 'Google sign-in is unavailable.');
  const { idToken } = z.object({ idToken: z.string().min(1).max(5000) }).parse(req.body);
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, googleKeys, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: clientId, algorithms: ['RS256'] }));
  } catch { throw new HttpError(401, 'Google sign-in could not be verified.'); }
  if (!payload.sub || payload.email_verified !== true) throw new HttpError(401, 'Google must verify this email.');
  const address = email.parse(payload.email);
  const user = await Users.findOne({ googleId: payload.sub });
  if (user) { res.json(await issue(user)); return; }
  if (await Users.exists({ email: address })) throw new HttpError(409, 'This email already has a StoryVerse account.');
  res.json(await issue(await Users.create({ googleId: payload.sub, email: address, name: String(payload.name ?? 'Reader').slice(0, 60) })));
});
auth.post('/refresh', async (req, res) => {
  const refreshToken = z.string().min(1).max(128).parse(req.body.refreshToken);
  const token = await Tokens.findOneAndDelete({ hash: hash(refreshToken), expiresAt: { $gt: new Date() } });
  const user = token && await Users.findById(token.owner);
  if (!token || !user) throw new HttpError(401, 'Your StoryVerse session has expired.');
  res.json(await issue(user, token.family as ReturnType<typeof randomUUID>));
});
auth.post('/logout', async (req, res) => {
  await Tokens.deleteOne({ hash: hash(z.string().min(1).max(128).parse(req.body.refreshToken)) });
  res.sendStatus(204);
});
auth.post('/forgot-password', accountOnly, async (req, res) => {
  const address = email.parse(req.body.email);
  const { RESEND_API_KEY, PASSWORD_RESET_FROM } = process.env;
  if (!RESEND_API_KEY || !PASSWORD_RESET_FROM) throw new HttpError(503, 'Password reset email is unavailable.');
  const user = await Users.findOne({ email: address });
  if (user?.password) {
    const code = randomBytes(16).toString('hex');
    user.resetHash = hash(code);
    user.resetUntil = new Date(Date.now() + 15 * 60000);
    await user.save();
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: PASSWORD_RESET_FROM, to: [address], subject: 'Reset your StoryVerse password', text: 'Your password reset code is ' + code + '. It expires in 15 minutes.' }),
      });
      if (!response.ok) console.error('Password reset delivery failed.');
    } catch { console.error('Password reset delivery failed.'); }
  }
  res.sendStatus(204);
});
auth.post('/reset-password', accountOnly, async (req, res) => {
  const input = z.object({ email, password, code: z.string().trim().toLowerCase().regex(/^[a-f0-9]{32}$/) }).parse(req.body);
  const user = await Users.findOneAndUpdate({
    email: input.email, resetHash: hash(input.code), resetUntil: { $gt: new Date() },
  }, { $set: { password: saltAndHash(input.password) }, $unset: { resetHash: '', resetUntil: '' } });
  if (!user) throw new HttpError(422, 'The reset code is invalid or expired.');
  await Tokens.deleteMany({ owner: user.id });
  res.sendStatus(204);
});
auth.get('/me', authenticate, async (_req, res) => {
  const user = await Users.findById(res.locals.owner);
  if (!user) throw new HttpError(404, 'Account not found.');
  res.json(profile(user));
});
auth.patch('/me', authenticate, async (req, res) => {
  const changes = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    avatar: z.string().url().startsWith('https://').max(1000).or(z.literal('')).optional(),
    preferences: z.object({ notifications: z.boolean(), privateProfile: z.boolean() }).optional(),
  }).parse(req.body);
  const user = await Users.findByIdAndUpdate(res.locals.owner, { $set: changes }, { new: true });
  if (!user) throw new HttpError(404, 'Account not found.');
  res.json(profile(user));
});
auth.delete('/me', authenticate, async (_req, res) => {
  const owner = res.locals.owner;
  const ownedStories = await Stories.find({ owner }).select('_id').lean();
  const storyIds = ownedStories.map(story => String(story._id));
  if (await Images.exists({ owner })) throw new HttpError(409, 'Remove your generated images before deleting your account.');
  await Promise.all([
    Tokens.deleteMany({ owner }), Bookmarks.deleteMany({ $or: [{ owner }, { storyId: { $in: storyIds } }] }),
    Sessions.deleteMany({ owner }), Reports.deleteMany({ owner }), Stories.deleteMany({ owner }),
    NotificationDevices.deleteMany({ owner }), Subscriptions.deleteMany({ owner }),
    AiKeyrings.deleteOne({ _id: owner }),
    Usage.deleteMany({ _id: { $regex: '^' + owner + ':' } }),
    Connections.deleteMany({ $or: [{ owner }, { target: owner }] }),
    Reactions.deleteMany({ $or: [{ owner }, { storyId: { $in: storyIds } }] }),
  ]);
  await Users.deleteOne({ _id: owner });
  res.sendStatus(204);
});

