import { Schema, model } from 'mongoose';

const mixed = Schema.Types.Mixed;
const owner = { type: String, required: true, index: true };
export const Users = model('User', new Schema({
  email: { type: String, required: true, unique: true }, name: String, password: String,
  googleId: { type: String, unique: true, sparse: true }, avatar: String,
  guestHash: { type: String, unique: true, sparse: true, select: false },
  guest: { type: Boolean, default: false },
  imageCredits: { type: Number, default: 5, min: 0 },
  creditPurchases: { type: [String], default: [] },
  preferences: { type: mixed, default: () => ({ notifications: false, privateProfile: false }) },
  resetHash: String, resetUntil: Date,
}, { timestamps: true }));
const aiKeySchema = new Schema({
  provider: String,
  id: { type: String, required: true },
  label: { type: String, required: true },
  suffix: { type: String, required: true },
  digest: { type: String, required: true },
  revision: { type: String, required: true },
  encrypted: { type: String, required: true },
  requests: { type: Number, default: 0 },
  lastUsedAt: Date,
  limits: mixed,
}, { _id: false });
export const AiKeyrings = model('AiKeyring', new Schema({
  _id: String, activeId: { type: String, default: null }, keys: [aiKeySchema],
}));
export const Tokens = model('RefreshToken', new Schema({
  owner, hash: { type: String, unique: true }, expiresAt: { type: Date, expires: 0 }, family: String,
}));
const storySchema = new Schema({
  owner, content: { type: mixed, required: true },
  likes: { type: Number, default: 0 }, ratings: { type: Number, default: 0 },
}, { timestamps: true, optimisticConcurrency: true });
storySchema.index({ 'content.visibility': 1, 'content.draft': 1, updatedAt: -1 });
storySchema.index({ owner: 1, updatedAt: -1 });
storySchema.index({ 'content.characters.id': 1 });
export const Stories = model('Story', storySchema);
const sessionSchema = new Schema({
  owner, storyId: { type: String, required: true }, snapshot: { type: mixed, required: true },
  mode: { type: String, required: true }, setup: { type: mixed, required: true },
  turns: { type: [mixed], default: [] }, summary: { type: String, default: '' },
  summarized: { type: Number, default: 0 }, memories: { type: [String], default: [] },
  deletedMemories: { type: [String], default: [] },
}, { timestamps: true, optimisticConcurrency: true });
sessionSchema.index({ owner: 1, updatedAt: -1 });
export const Sessions = model('StorySession', sessionSchema);
const bookmarkSchema = new Schema({ owner, storyId: { type: String, required: true } }, { timestamps: true });
bookmarkSchema.index({ owner: 1, storyId: 1 }, { unique: true });
export const Bookmarks = model('StoryBookmark', bookmarkSchema);
export const Reports = model('Report', new Schema({ owner, storyId: String, reason: String, status: { type: String, default: 'open' } }, { timestamps: true }));
export const Images = model('GeneratedImage', new Schema({ owner, storyId: String, prompt: String, url: String, assetId: String }, { timestamps: true }));
export const NotificationDevices = model('Notification', new Schema({ owner, token: { type: String, unique: true, required: true } }));
export const Subscriptions = model('Subscription', new Schema({
  owner, hash: { type: String, unique: true, required: true }, token: String, productId: String,
  expiresAt: Date, checkedAt: Date, acknowledged: Boolean,
}));
export const Usage = model('Usage', new Schema({ _id: String, count: Number, expiresAt: { type: Date, expires: 0 } }));
const connectionSchema = new Schema({ owner, target: { type: String, index: true, required: true }, kind: String });
connectionSchema.index({ owner: 1, target: 1, kind: 1 }, { unique: true });
export const Connections = model('CreatorConnection', connectionSchema);
const reactionSchema = new Schema({ owner, storyId: { type: String, required: true }, liked: Boolean, rating: Number });
reactionSchema.index({ storyId: 1, owner: 1 }, { unique: true });
export const Reactions = model('StoryReaction', reactionSchema);

