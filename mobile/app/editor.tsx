import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { AuthGate, Filters } from '../components/catalog';
import { Busy, Button, colors, Field, Heading, Notice, Page, Panel, row, Type } from '../components/ui';
import { message, useData } from '../hooks/useData';
import { api } from '../services/api';
import { pickPicture } from '../services/pictures';
import { emptyStory, genres, type Character, type Story } from '../services/types';
import { useAuth } from '../store/auth';

const world = [
  ['worldName', 'World name'], ['setting', 'Setting'], ['history', 'History'], ['locations', 'Locations'],
  ['worldEvents', 'Important events'], ['worldRules', 'World rules'], ['systems', 'Magic or technology'], ['society', 'Social structure'],
];
const plot = [
  ['objective', 'Main objective'], ['conflict', 'Main conflict'], ['plotEvents', 'Plot events'], ['tone', 'Tone'],
  ['writingStyle', 'Writing style'], ['storyRules', 'Story rules'], ['endings', 'Possible endings'],
];
const cast = [
  ['name', 'Name'], ['age', 'Age'], ['gender', 'Gender'], ['portrait', 'Portrait URL'], ['appearance', 'Appearance'],
  ['personality', 'Personality'], ['background', 'Background'], ['motivations', 'Motivations'], ['goals', 'Goals'],
  ['secrets', 'Secrets'], ['speakingStyle', 'Speaking style'], ['greeting', 'First greeting'], ['relationships', 'Relationships'],
  ['behavior', 'Behavior'], ['emotions', 'Emotional responses'], ['knowledge', 'Knowledge'], ['limitations', 'Limitations'],
  ['userRelationship', 'Relationship to player'], ['memories', 'Important memories'], ['instructions', 'Instructions'], ['voice', 'Preferred voice'],
];
const sections = ['Overview', 'World', 'Plot', 'Cast', 'AI draft'];
export default function Editor() {
  const { user } = useAuth();
  const { id, section } = useLocalSearchParams<{ id?: string; section?: string }>();
  const [active, select] = useState(section && sections.includes(section) ? section : sections[0]);
  const [draft, setDraft] = useState<Story>(emptyStory);
  const [idea, setIdea] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [index, setIndex] = useState(0);
  const { data, loading, error: loadError } = useData<Story>(id && user ? '/stories/' + id : null);
  useEffect(() => { if (data?.owned) setDraft(data); }, [data]);
  function change(key: string, value: unknown) { setDraft(current => ({ ...current, [key]: value })); }
  function editCharacter(next: Character) {
    setDraft(current => ({ ...current, characters: current.characters.map((character, position) => position === index ? next : character) }));
  }
  async function run(action: () => Promise<void>) {
    setWorking(true); setError('');
    try { await action(); } catch (error) { setError(message(error)); } finally { setWorking(false); }
  }
  function save(isDraft: boolean) {
    void run(async () => {
      const story = await api<Story>(id ? '/stories/' + id : '/stories', id ? 'PUT' : 'POST', { ...draft, draft: isDraft });
      router.replace({ pathname: '/story/[id]', params: { id: story.id! } });
    });
  }
  const fields = (values: string[][]) => values.map(([key, label]) => <Field key={key} label={label} multiline={key !== 'worldName' && key !== 'cover'} value={String(draft[key] ?? '')} onChangeText={value => change(key, value)} />);
  const character = draft.characters[index];
  return <Page>
    <Heading back title={id ? 'Edit story' : 'New story'} />
    {!user ? <AuthGate detail="Sign in to save your work." /> : loading ? <Busy /> : id && (loadError || !data?.owned) ? <Notice text={loadError || 'You cannot edit this story.'} /> : <>
      <Filters values={sections} selected={active} change={select} />
      {active === 'Overview' && <Panel>
        <Field label="Title" maxLength={120} value={draft.title} onChangeText={value => change('title', value)} />
        <Field label="Description" multiline value={draft.description} onChangeText={value => change('description', value)} />
        <Type kind="label">Genre</Type>
        <Filters values={genres} selected={draft.genre} change={value => change('genre', value)} />
        <Field label="Language" value={String(draft.language ?? '')} onChangeText={value => change('language', value)} />
        <Field label="Cover image URL" autoCapitalize="none" value={draft.cover ?? ''} onChangeText={value => change('cover', value)} />
        <Button title="Upload a cover" glyph="image-outline" tone="secondary" busy={working} onPress={() => void run(async () => {
          const url = await pickPicture(); if (url) change('cover', url);
        })} />
        <Field label="Cover image prompt" multiline value={String(draft.coverPrompt ?? '')} onChangeText={value => change('coverPrompt', value)} />
        <View style={[row, { justifyContent: 'space-between' }]}><Type>Public visibility</Type><Switch accessibilityLabel="Public visibility" value={draft.visibility === 'public'} onValueChange={value => change('visibility', value ? 'public' : 'private')} thumbColor={colors.violet} /></View>
        <View style={[row, { justifyContent: 'space-between' }]}><Type>Allow remixes</Type><Switch accessibilityLabel="Allow remixes" value={Boolean(draft.remixable)} onValueChange={value => change('remixable', value)} thumbColor={colors.violet} /></View>
      </Panel>}
      {active === 'World' && <Panel>{fields(world)}</Panel>}
      {active === 'Plot' && <Panel>{fields(plot)}</Panel>}
      {active === 'Cast' && <>
        <Button title="Add character" glyph="person-add-outline" tone="secondary" disabled={draft.characters.length >= 12} onPress={() => { setIndex(draft.characters.length); change('characters', [...draft.characters, { name: '' }]); }} />
        {!!draft.characters.length && <Filters values={draft.characters.map((entry, position) => (entry.name || 'Character') + ' · ' + (position + 1))} selected={(character?.name || 'Character') + ' · ' + (index + 1)} change={value => setIndex(Number(value.split(' · ').at(-1)) - 1)} />}
        {character && <Panel>
          {cast.map(([key, label], position) => <Field key={key} label={label} multiline={position >= 4} value={character[key] ?? ''} onChangeText={value => editCharacter({ ...character, [key]: value })} />)}
          <Button title="Upload portrait" tone="secondary" glyph="image-outline" busy={working} onPress={() => void run(async () => {
            const url = await pickPicture(); if (url) editCharacter({ ...character, portrait: url });
          })} />
          <Button title="Remove character" tone="ghost" onPress={() => { change('characters', draft.characters.filter((_, position) => position !== index)); setIndex(Math.max(0, index - 1)); }} />
        </Panel>}
      </>}
      {active === 'AI draft' && <Panel>
        <Field label="Your idea" placeholder="A lost heir returns beneath a moon that never sets…" multiline maxLength={3000} value={idea} onChangeText={setIdea} />
        <Button title="Generate story fields" glyph="sparkles-outline" busy={working} disabled={idea.trim().length < 5} onPress={() => void run(async () => {
          const result = await api<Story>('/stories/draft', 'POST', { idea });
          setDraft(result); setIndex(0); select('Overview');
        })} />
        <Button title="Generate a character" tone="secondary" busy={working} disabled={idea.trim().length < 5 || draft.characters.length >= 12} onPress={() => void run(async () => {
          const result = await api<Character>('/stories/draft-character', 'POST', { idea });
          setIndex(draft.characters.length); change('characters', [...draft.characters, result]); select('Cast');
        })} />
      </Panel>}
      {error && <Notice text={error} />}
      <Button title={draft.visibility === 'public' ? 'Publish story' : 'Save story'} busy={working} disabled={!draft.title.trim() || draft.characters.some(item => !item.name.trim())} onPress={() => save(false)} />
      <Button title="Save as draft" tone="secondary" busy={working} disabled={!draft.title.trim() || draft.characters.some(item => !item.name.trim())} onPress={() => save(true)} />
    </>}
  </Page>;
}

