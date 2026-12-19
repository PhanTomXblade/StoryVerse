import { z } from 'zod';

const line = z.string().trim().max(500).default('');
const prose = z.string().trim().max(5000).default('');
const media = z.string().url().startsWith('https://').max(1000).or(z.literal('')).default('');
export const genres = ['Fantasy', 'Romance', 'Sci-fi', 'Mystery', 'Horror', 'Adventure'] as const;
export const character = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(100), age: line, gender: line, portrait: media,
  appearance: prose, personality: prose, background: prose, motivations: prose,
  goals: prose, secrets: prose, speakingStyle: prose, greeting: prose, relationships: prose,
  behavior: prose, emotions: prose, knowledge: prose, limitations: prose,
  userRelationship: prose, memories: prose, instructions: prose, voice: line,
});
export const storyInput = z.object({
  title: z.string().trim().min(1).max(120), description: prose, cover: media,
  coverPrompt: prose, genre: z.enum(genres).default('Fantasy'), language: line,
  visibility: z.enum(['private', 'public']).default('private'), draft: z.boolean().default(true),
  remixable: z.boolean().default(false),
  worldName: line, setting: prose, history: prose, locations: prose, worldEvents: prose,
  worldRules: prose, systems: prose, society: prose, objective: prose, conflict: prose,
  plotEvents: prose, tone: prose, writingStyle: prose, storyRules: prose, endings: prose,
  characters: z.array(character).max(12).refine(values => new Set(values.map(value => value.name.toLowerCase())).size === values.length,
    'Use a unique name for each character.').default([]),
});
export const replyLength = z.enum(['short', 'balanced', 'long']);
export const generationProvider = z.enum(['groq', 'local']);
export const setup = z.object({
  name: line, appearance: prose, personality: prose, role: line, scenario: prose, writingStyle: prose,
  replyLength: replyLength.default('balanced'),
  provider: generationProvider.default('groq'),
  narrator: z.boolean().default(false), activeCharacters: z.array(z.string().max(100)).max(12).default([]),
});
export const mode = z.enum(['story', 'roleplay']);
export const attributes = ['trust', 'friendship', 'romance', 'respect', 'rivalry', 'affection'] as const;
export const turnInput = z.object({
  requestId: z.uuid(), text: z.string().trim().max(4000).default(''),
  action: z.enum(['open', 'continue', 'respond', 'regenerate', 'edit']).default('respond'),
  speaker: z.string().max(100).optional(), image: media,
});
export const output = z.object({
  text: z.string().min(1).max(8500), speaker: z.string().max(100).default(''),
  scene: z.string().max(200), choices: z.array(z.string().min(1).max(400)).max(5).default([]),
  ending: z.enum(['good', 'bad', 'neutral', 'secret', 'alternative']).nullable().default(null),
  event: z.string().max(500).default(''), chapterAdvanced: z.boolean().default(false),
  facts: z.array(z.string().min(1).max(500)).max(5).default([]),
  deltas: z.array(z.object({
    character: z.string(), attribute: z.enum(attributes), amount: z.number().int().min(-8).max(8),
    reason: z.string().min(1).max(300),
  })).max(8).default([]),
});

export type Story = z.infer<typeof storyInput>;
export type Setup = z.infer<typeof setup>;
export type Mode = z.infer<typeof mode>;
export type TurnInput = z.infer<typeof turnInput>;
export type Output = z.infer<typeof output>;
export type Turn = { requestId: string; mode: Mode; text: string; image: string; reply: Output; time: string; archived?: boolean };
export type Relationship = Record<(typeof attributes)[number], number>;
export type Progress = {
  scene: string; chapter: number; ending: Output['ending']; choices: string[];
  relationships: Record<string, Relationship>; summary: string; turns: Turn[];
};

export function progress(turns: Turn[], summary: string, characters: string[]): Progress {
  const relationships = Object.fromEntries(characters.map(name => [
    name, { trust: 50, friendship: 20, romance: 0, respect: 50, rivalry: 0, affection: 10 },
  ])) as Record<string, Relationship>;
  let chapter = 1;
  let ending: Output['ending'] = null;
  for (const turn of turns) {
    if (turn.mode === 'story' && turn.reply.chapterAdvanced && turn.text) chapter += 1;
    if (turn.mode === 'story') ending = turn.reply.ending;
    for (const delta of turn.reply.deltas) {
      const scores = Object.hasOwn(relationships, delta.character) ? relationships[delta.character] : undefined;
      if (scores && turn.text) {
        scores[delta.attribute] = Math.max(0, Math.min(100, scores[delta.attribute] + delta.amount));
      }
    }
  }
  const last = turns.at(-1);
  return { scene: last?.reply.scene ?? '', chapter, ending, choices: last?.mode === 'story' ? last.reply.choices : [], relationships, summary, turns };
}

export function representativeMemory(turns: Turn[], edited: string[], deleted: string[], query: string) {
  const words = new Set(query.toLowerCase().match(/[a-z]{4,}/g));
  const candidates = [...new Set([...edited, ...turns.flatMap(turn => turn.reply.facts)])].filter(value => !deleted.includes(value));
  const score = (value: string) => (value.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(word => words.has(word)).length;
  return candidates.reverse().sort((a, b) => score(b) - score(a)).slice(0, 12);
}

