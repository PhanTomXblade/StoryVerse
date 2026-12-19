export const genres = ['Fantasy', 'Romance', 'Sci-fi', 'Mystery', 'Horror', 'Adventure'] as const;
export type Genre = typeof genres[number];
export type Mode = 'story' | 'roleplay';
export type Character = { name: string; portrait?: string; [key: string]: string | undefined };
export type Story = {
  id?: string; owned?: boolean; creatorId?: string; title: string; description: string; genre: Genre; cover?: string;
  worldName?: string; visibility: 'private' | 'public'; draft: boolean; remixable?: boolean;
  characters: Character[];
} & Record<string, unknown>;
export type ReplyLength = 'short' | 'balanced' | 'long';
export type GenerationProvider = 'groq' | 'local';
export type Setup = { name: string; appearance: string; personality: string; role: string; scenario: string; writingStyle: string; narrator: boolean; activeCharacters: string[]; replyLength: ReplyLength; provider: GenerationProvider };
export type Turn = {
  requestId: string; mode: Mode; text: string; image?: string; time: string;
  reply: { text: string; speaker: string; scene: string; choices: string[]; ending?: string; event: string; deltas: { character: string; attribute: string; amount: number; reason: string }[] };
};
export type SessionRow = { id: string; storyId: string; title: string; genre: Genre; cover?: string; mode: Mode; scene: string; chapter: number; ending: string | null; updatedAt: string; hasRoleplay: boolean };
export type Session = SessionRow & {
  characters: Character[]; memories: string[]; setup: Setup;
  state: { choices: string[]; relationships: Record<string, Record<string, number>>; turns: Turn[]; chapter: number };
};
export type GeneratedImage = { _id: string; prompt: string; url: string; storyId?: string };
export const featured: Story = {
  id: '675000000000000000000001', title: 'The Hollow Crown', genre: 'Fantasy',
  description: 'A vanished heir returns to a kingdom that has already crowned a stranger.',
  worldName: 'Vesperholt', visibility: 'public', draft: false, remixable: true, characters: [{ name: 'Aria Vale', appearance: 'The keeper of forgotten names.' }],
};
export const emptyStory: Story = { title: '', description: '', genre: 'Fantasy', visibility: 'private', draft: true, characters: [] };
export const emptySetup: Setup = { name: '', appearance: '', personality: '', role: '', scenario: '', writingStyle: '', narrator: false, activeCharacters: [], replyLength: 'balanced', provider: 'groq' };

