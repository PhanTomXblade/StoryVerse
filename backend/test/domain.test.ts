import assert from 'node:assert/strict';
import { test } from 'node:test';
import { output, progress, representativeMemory, storyInput, type Turn } from '../src/domain.js';

function turn(mode: Turn['mode'], user: string, reply: object): Turn {
  return { mode, requestId: 'turn', text: user, image: '', time: new Date().toISOString(), reply: output.parse({ text: 'Reply', scene: 'North Gate', ...reply }) };
}

test('a shared session keeps story progress and relationship changes across modes', () => {
  const story = turn('story', 'Open the gate', {
    chapterAdvanced: true, facts: ['Aria holds the gate key.'],
    deltas: [{ character: 'Aria', attribute: 'trust', amount: 8, reason: 'You kept a promise.' }],
  });
  const roleplay = turn('roleplay', 'Ask Aria about the key', {
    scene: 'The Archive', facts: ['The key was made of copper.'],
    deltas: [{ character: 'Aria', attribute: 'respect', amount: 3, reason: 'You asked directly.' }],
  });
  const state = progress([story, roleplay], '', ['Aria']);
  assert.equal(state.chapter, 2);
  assert.equal(state.scene, 'The Archive');
  assert.equal(state.relationships.Aria.trust, 58);
  assert.equal(state.relationships.Aria.respect, 53);
  assert.deepEqual(state.choices, []);
  assert.deepEqual(representativeMemory([story, roleplay], ['Aria hid in the archive.'], [story.reply.facts[0]], 'archive'), ['Aria hid in the archive.', 'The key was made of copper.']);
  assert.equal(progress([story], '', ['Aria']).relationships.Aria.respect, 50);
});

test('duplicate cast names are rejected regardless of casing', () => {
  assert.equal(storyInput.safeParse({ title: 'First draft', characters: [{ name: 'Aria' }, { name: 'aria' }] }).success, false);
});

