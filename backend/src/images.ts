import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { moderate } from './ai.js';
import { authenticate } from './auth.js';
import { HttpError } from './http.js';
import { Images } from './models.js';

function cloud() {
  const { CLOUDINARY_CLOUD_NAME: name, CLOUDINARY_API_KEY: key, CLOUDINARY_API_SECRET: secret } = process.env;
  if (!name || !key || !secret) throw new HttpError(503, 'Image storage is unavailable.');
  return { name, key, secret };
}

async function cloudRequest(action: 'upload' | 'destroy', id: string, image?: string) {
  const { name, key, secret } = cloud();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHash('sha256').update('public_id=' + id + '&timestamp=' + timestamp + secret).digest('hex');
  const data = new FormData();
  for (const [keyName, value] of Object.entries({ public_id: id, timestamp, signature, api_key: key })) data.set(keyName, value);
  if (image) data.set('file', image);
  const response = await fetch('https://api.cloudinary.com/v1_1/' + encodeURIComponent(name) + '/image/' + action, {
    method: 'POST', body: data, signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new HttpError(502, 'Image storage request failed.');
  return response.json() as Promise<{ secure_url?: string; result?: string }>;
}
export const images = Router();
images.use(authenticate);
images.get('/', async (req, res) => {
  const page = z.coerce.number().int().min(1).max(1000).default(1).parse(req.query.page);
  res.json(await Images.find({ owner: res.locals.owner }).select('prompt url storyId createdAt').sort({ createdAt: -1 }).skip((page - 1) * 25).limit(25));
});
images.post('/upload', async (req, res) => {
  const { base64 } = z.object({ base64: z.string().min(100).max(5_500_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).parse(req.body);
  const bytes = Buffer.from(base64, 'base64');
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) throw new HttpError(422, 'Choose a JPEG image.');
  const uri = 'data:image/jpeg;base64,' + base64;
  cloud();
  await moderate(res.locals.owner, [{ type: 'image_url', image_url: { url: uri } }]);
  const row = new Images({ owner: res.locals.owner, prompt: 'Uploaded image' });
  const assetId = 'storyverse/' + row.id;
  const result = await cloudRequest('upload', assetId, uri);
  try {
    if (!result.secure_url) throw new HttpError(502, 'Image storage returned no URL.');
    row.assetId = assetId;
    row.url = result.secure_url;
    await row.save();
  } catch (error) {
    await cloudRequest('destroy', assetId).catch(() => undefined);
    throw error;
  }
  res.status(201).json({ _id: row.id, prompt: row.prompt, url: row.url });
});
images.post('/generate', () => {
  throw new HttpError(501, 'Image generation is unavailable with Groq. Upload an image to use it in your story.');
});
images.delete('/:id', async (req, res) => {
  const row = await Images.findOne({ _id: req.params.id, owner: res.locals.owner });
  if (!row) throw new HttpError(404, 'Image not found.');
  if (row.assetId) await cloudRequest('destroy', row.assetId);
  await row.deleteOne();
  res.sendStatus(204);
});

