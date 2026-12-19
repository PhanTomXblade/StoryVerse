import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { NotificationDevices, Users } from './models.js';

export const notifications = Router();
notifications.use(authenticate);
notifications.post('/device', async (req, res) => {
  const token = z.string().max(200).regex(/^(ExponentPushToken|ExpoPushToken)\[[a-zA-Z0-9_-]+\]$/).parse(req.body.token);
  const owner = res.locals.owner;
  await NotificationDevices.updateOne({ token }, { $set: { token, owner } }, { upsert: true });
  await Users.updateOne({ _id: owner }, { $set: { 'preferences.notifications': true } });
  res.sendStatus(204);
});
notifications.delete('/device', async (_req, res) => {
  const owner = res.locals.owner;
  await Users.updateOne({ _id: owner }, { $set: { 'preferences.notifications': false } });
  await NotificationDevices.deleteMany({ owner });
  res.sendStatus(204);
});

export async function notifyTurn(owner: string, id: string) {
  const devices = await NotificationDevices.find({ owner }).limit(10).lean();
  if (!devices.length) return;
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST', signal: AbortSignal.timeout(6000), headers: {
      'Content-Type': 'application/json',
      ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: 'Bearer ' + process.env.EXPO_ACCESS_TOKEN } : {}),
    },
    body: JSON.stringify(devices.map(({ token }) => ({
      to: token, title: 'StoryVerse', body: 'Your story has a new turn.', channelId: 'stories', data: { sessionId: id },
    }))),
  });
  if (!response.ok) throw new Error('Push delivery request failed.');
  const result = await response.json() as { data?: { details?: { error?: string } }[] };
  const invalid = devices.filter((_, index) => result.data?.[index]?.details?.error === 'DeviceNotRegistered');
  if (invalid.length) await NotificationDevices.deleteMany({ _id: { $in: invalid.map(device => device._id) } });
}

