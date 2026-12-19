import './config.js';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { auth } from './auth.js';
import { errors } from './http.js';
import { stories } from './stories.js';
import { ai, sessions } from './sessions.js';
import { images } from './images.js';
import { billing } from './billing.js';
import { notifications } from './notifications.js';
import { community } from './community.js';
import { apiKeys } from './api-keys.js';
import { characters, withCastIds } from './characters.js';
import { Stories } from './models.js';
import { storyInput } from './domain.js';

const { MONGODB_URI, JWT_SECRET, PORT = '4000' } = process.env;
if (!MONGODB_URI || !JWT_SECRET || Buffer.byteLength(JWT_SECRET) < 32) {
  throw new Error('Set MONGODB_URI and a JWT_SECRET of at least 32 bytes.');
}
await mongoose.connect(MONGODB_URI);
const featuredId = '675000000000000000000001';
await Stories.updateOne({ _id: featuredId }, { $setOnInsert: {
  owner: 'storyverse-editorial',
  content: withCastIds(storyInput.parse({
    title: 'The Hollow Crown', genre: 'Fantasy', language: 'English', visibility: 'public', draft: false, remixable: true,
    description: 'A vanished heir returns to a kingdom that has already crowned a stranger.',
    worldName: 'Vesperholt', setting: 'A mountain kingdom where the moon never sets and the dead leave one silver feather behind.',
    objective: 'Learn why the crown remembers your name.', conflict: 'A royal succession built on erased memories is about to unravel.',
    tone: 'Atmospheric, suspenseful, darkly hopeful', endings: 'The crown is redeemed, surrendered, broken, or returned to its original keeper.',
    characters: [{ name: 'Aria Vale', age: '32', personality: 'Watchful, wry, and secretly loyal to the missing heir.', background: 'A court archivist whose family was blamed for opening the ruined north gate.', appearance: 'Dark curls, silver spectacles and an ink-stained coat.', greeting: 'It took you long enough. Do you remember me yet?' }],
  })),
}}, { upsert: true });

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY_HOPS) app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
app.use(helmet());
app.get('/health', (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ service: 'storyverse', status: ready ? 'ok' : 'unavailable' });
});
const limit = (max: number) => rateLimit({ windowMs: 60000, limit: max, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many requests. Try again in a minute.' } });
app.use('/api', limit(100));
app.use(['/api/auth/guest', '/api/auth/login', '/api/auth/register', '/api/auth/google', '/api/auth/refresh', '/api/auth/forgot-password', '/api/auth/reset-password'], limit(12));
app.use('/api/images/upload', limit(10), express.json({ limit: '6mb' }));
app.use('/api', express.json({ limit: '160kb' }));
app.use(['/api/ai', '/api/images/generate', '/api/stories/draft', '/api/stories/draft-character', '/api/sessions/:id/messages'], limit(18));
app.use('/api/auth', auth);
app.use('/api/stories', stories);
app.use('/api/characters', characters);
app.use('/api/sessions', sessions);
app.use('/api/ai', ai);
app.use('/api/api-keys', limit(24), apiKeys);
app.use('/api/images', images);
app.use('/api/subscriptions', billing);
app.use('/api/notifications', notifications);
app.use('/api/community', community);
app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
app.use(errors);
export const server = app.listen(Number(PORT), process.env.BIND_HOST || '127.0.0.1');
server.once('listening', () => console.log('StoryVerse API listening on port ' + PORT));
server.once('error', (error: NodeJS.ErrnoException) => {
  console.error('StoryVerse API could not bind to port ' + PORT + (error.code ? ' (' + error.code + ').' : '.'));
  void mongoose.disconnect().finally(() => process.exit(1));
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
  server.close(() => { void mongoose.disconnect().finally(() => process.exit()); });
});

