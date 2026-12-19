import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { HttpError } from './http.js';
import { Subscriptions, Usage, Users } from './models.js';

const packageName = 'com.storyverse.android';
const product = () => process.env.GOOGLE_PLAY_SUBSCRIPTION_ID;
const creditPack = () => {
  const id = process.env.GOOGLE_PLAY_IMAGE_PACK_ID;
  const credits = Number(process.env.GOOGLE_PLAY_IMAGE_PACK_CREDITS);
  return id && Number.isInteger(credits) && credits > 0 && credits <= 1000 ? { id, credits } : null;
};
const enabled = () => Boolean((product() || creditPack()) && process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_KEY);
const accountId = (owner: string) => createHmac('sha256', process.env.JWT_SECRET!).update('play:' + owner).digest('hex');
const tokenKey = () => createHash('sha256').update('play encryption:' + process.env.JWT_SECRET).digest();
const uniqueToken = (token: string) => createHash('sha256').update(token).digest('hex');
function seal(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tokenKey(), iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}
function open(value: string) {
  const data = Buffer.from(value, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', tokenKey(), data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString();
}
let oauth: { token: string; expires: number } | undefined;

async function playRequest(path: string, method = 'GET') {
  if (!enabled()) throw new HttpError(503, 'Google Play Billing is unavailable.');
  if (!oauth || oauth.expires < Date.now()) {
    const privateKey = await importPKCS8(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_KEY!.replaceAll('\\n', '\n'), 'RS256');
    const url = 'https://oauth2.googleapis.com/token';
    const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/androidpublisher' })
      .setProtectedHeader({ alg: 'RS256' }).setIssuer(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL!)
      .setAudience(url).setIssuedAt().setExpirationTime('50m').sign(privateKey);
    const response = await fetch(url, {
      method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new HttpError(502, 'Google Play authorization failed.');
    const data = await response.json() as { access_token: string; expires_in: number };
    oauth = { token: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
  }
  return fetch('https://androidpublisher.googleapis.com/androidpublisher/v3/applications/' + packageName + path, {
    method, headers: { Authorization: 'Bearer ' + oauth.token, 'Content-Type': 'application/json' },
    body: path.endsWith(':acknowledge') ? '{}' : undefined, signal: AbortSignal.timeout(10000),
  });
}

type Record = {
  subscriptionState: string; acknowledgementState: string; linkedPurchaseToken?: string;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  lineItems?: { productId: string; expiryTime: string }[];
};
async function verify(token: string, owner: string, acknowledge: boolean) {
  const encoded = encodeURIComponent(token);
  const response = await playRequest('/purchases/subscriptionsv2/tokens/' + encoded);
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new HttpError(502, 'Google Play purchase verification failed.');
  const receipt = await response.json() as Record;
  if (receipt.externalAccountIdentifiers?.obfuscatedExternalAccountId !== accountId(owner)) throw new HttpError(403, 'This purchase belongs to another account.');
  const id = product()!;
  const expiry = receipt.lineItems?.filter(line => line.productId === id)
    .map(line => Date.parse(line.expiryTime)).filter(Number.isFinite).sort((a, b) => b - a)[0];
  const eligible = ['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED'].includes(receipt.subscriptionState);
  if (!expiry || expiry <= Date.now() || !eligible) return null;
  const hash = uniqueToken(token);
  await Subscriptions.updateOne({ owner, hash }, { $set: {
    owner, hash, token: seal(token), productId: id, expiresAt: new Date(expiry), checkedAt: new Date(),
    acknowledged: receipt.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  } }, { upsert: true });
  if (receipt.linkedPurchaseToken && receipt.linkedPurchaseToken !== token) {
    await Subscriptions.deleteOne({ hash: uniqueToken(receipt.linkedPurchaseToken) });
  }
  if (acknowledge && receipt.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING') {
    const result = await playRequest('/purchases/subscriptions/' + encodeURIComponent(id) + '/tokens/' + encoded + ':acknowledge', 'POST');
    if (!result.ok) throw new HttpError(502, 'Google Play could not finalize the purchase. Restore it to retry.');
    await Subscriptions.updateOne({ owner, hash }, { acknowledged: true });
  }
  return new Date(expiry);
}

async function entitlement(owner: string) {
  if (!enabled() || !product()) return null;
  const rows = await Subscriptions.find({ owner }).sort({ expiresAt: -1 }).limit(5);
  for (const row of rows) {
    if (row.acknowledged && row.expiresAt && row.expiresAt.getTime() > Date.now() &&
      row.checkedAt && row.checkedAt.getTime() > Date.now() - 15 * 60000) return row.expiresAt;
    const expiry = await verify(open(row.token!), owner, false);
    if (expiry && row.acknowledged) return expiry;
    if (!expiry) await row.deleteOne();
  }
  return null;
}

export async function reserveTurn(owner: string) {
  const premium = await entitlement(owner);
  const date = new Date().toISOString().slice(0, 10);
  const id = owner + ':' + date;
  await Usage.updateOne({ _id: id }, { $setOnInsert: { count: 0, expiresAt: new Date(Date.now() + 3 * 86400000) } }, { upsert: true });
  const result = await Usage.updateOne({ _id: id, count: { $lt: premium ? 180 : 35 } }, { $inc: { count: 1 } });
  if (!result.modifiedCount) throw new HttpError(429, 'You have reached today’s AI turn allowance.');
  return () => Usage.updateOne({ _id: id, count: { $gt: 0 } }, { $inc: { count: -1 } });
}

export const billing = Router();
billing.use(authenticate);
billing.get('/plans', (_req, res) => {
  res.json({
    enabled: enabled() && Boolean(product()), productId: enabled() ? product() ?? null : null, creditPack: null,
    accountId: accountId(res.locals.owner), freeTurns: 35, premiumTurns: 180,
  });
});
billing.get('/status', async (_req, res) => {
  const expiry = await entitlement(res.locals.owner);
  res.json({ premium: Boolean(expiry), expiry });
});
billing.post('/verify', async (req, res) => {
  if (!product()) throw new HttpError(503, 'Google Play subscriptions are unavailable.');
  const token = z.string().min(10).max(3000).parse(req.body.purchaseToken);
  const expiry = await verify(token, res.locals.owner, true);
  if (!expiry) throw new HttpError(422, 'Google Play has not confirmed an active subscription.');
  res.json({ premium: true, expiry });
});
billing.post('/credits/verify', async (req, res) => {
  const pack = creditPack();
  if (!pack || !enabled()) throw new HttpError(503, 'Google Play image credit packs are unavailable.');
  const token = z.string().min(10).max(3000).parse(req.body.purchaseToken);
  const owner = res.locals.owner;
  const path = '/purchases/products/' + encodeURIComponent(pack.id) + '/tokens/' + encodeURIComponent(token);
  const response = await playRequest(path);
  if (response.status === 404 || response.status === 410) throw new HttpError(422, 'Google Play could not find this purchase.');
  if (!response.ok) throw new HttpError(502, 'Google Play purchase verification failed.');
  const receipt = z.object({
    obfuscatedExternalAccountId: z.string().optional(), purchaseState: z.number(), consumptionState: z.number(),
    quantity: z.number().int().min(1).max(100).default(1), productId: z.string().optional(),
  }).parse(await response.json());
  if (receipt.obfuscatedExternalAccountId !== accountId(owner) || (receipt.productId && receipt.productId !== pack.id)) {
    throw new HttpError(403, 'This purchase does not match your account or credit pack.');
  }
  if (receipt.purchaseState !== 0) throw new HttpError(422, 'Google Play has not confirmed payment.');
  const hash = uniqueToken(token);
  if (receipt.consumptionState === 0) {
    await Users.updateOne({ _id: owner, creditPurchases: { $ne: hash } }, {
      $inc: { imageCredits: receipt.quantity * pack.credits }, $addToSet: { creditPurchases: hash },
    });
    const consumed = await playRequest(path + ':consume', 'POST');
    if (!consumed.ok) {
      const recheck = await playRequest(path);
      const confirmed = recheck.ok && (await recheck.json() as { consumptionState?: number }).consumptionState === 1;
      if (!confirmed) throw new HttpError(502, 'Google Play could not finalize the credit purchase. Restore it to retry.');
    }
  }
  const user = await Users.findOne({ _id: owner, creditPurchases: hash }).select('imageCredits');
  if (!user) throw new HttpError(409, 'This purchase was already fulfilled.');
  res.json({ imageCredits: user.imageCredits });
});

