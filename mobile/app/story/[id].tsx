import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { AuthGate, Filters } from '../../components/catalog';
import { ModelPicker, ReplyLengthPicker, RoleplaySetup } from '../../components/setup';
import { Busy, Button, colors, Cover, Field, Heading, Notice, Page, Panel, SmallButton, Type } from '../../components/ui';
import { message, useData } from '../../hooks/useData';
import { api } from '../../services/api';
import { emptySetup, featured, type Mode, type Session, type Story } from '../../services/types';
import { useAuth } from '../../store/auth';

type Reaction = { likes: number; rating: number | null; ratings: number; liked: boolean; myRating: number | null };
export default function StoryDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { data, error, loading } = useData<Story>(user ? '/stories/' + id : null);
  const story = data ?? (id === featured.id ? featured : undefined);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [setupVisible, setSetupVisible] = useState(false);
  const [setup, setSetup] = useState(emptySetup);
  const [report, setReport] = useState<string>();
  const [bookmarked, mark] = useState<boolean>();
  const bookmarks = useData<Story[]>(user ? '/stories?scope=saved' : null);
  const reaction = useData<Reaction>(user && story?.visibility === 'public' && !story.draft ? '/community/reactions/' + id : null);
  const [updatedReaction, setUpdatedReaction] = useState<Reaction>();
  const stats = updatedReaction ?? reaction.data;
  const saved = bookmarked ?? Boolean(bookmarks.data?.some(item => item.id === id));
  async function run(action: () => Promise<void>) {
    setBusy(true); setFeedback('');
    try { await action(); } catch (error) { setFeedback(message(error)); } finally { setBusy(false); }
  }
  function play(mode: Mode) {
    void run(async () => {
      const result = await api<Session>('/sessions', 'POST', { storyId: id, mode, setup });
      router.push({ pathname: '/play/[id]', params: { id: result.id } });
    });
  }
  return <Page>
    {!story ? <>
      <Heading back title="Story" />
      {loading && <Busy />}
      {error && <Notice text={error} />}
      {!user && <AuthGate detail="Sign in to read published stories." />}
    </> : <>
      <SmallButton glyph="arrow-back-outline" label="Go back" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
      <Cover id={id} url={story.cover} height={305}>
        <View style={{ padding: 20, gap: 5 }}>
          <Type kind="label" style={{ color: colors.pale, letterSpacing: 1.1 }}>{story.genre.toUpperCase()}</Type>
          <Type kind="display">{story.title}</Type>
          {!!story.worldName && <Type kind="muted">{story.worldName}</Type>}
        </View>
      </Cover>
      <Type>{story.description}</Type>
      {user && story.creatorId && <Button title="View creator profile" tone="ghost" glyph="person-circle-outline" onPress={() => router.push({ pathname: '/creator/[id]', params: { id: story.creatorId! } })} />}
      {!!story.characters.length && <Panel>
        <Type kind="title">Cast</Type>
        {story.characters.map((character, index) => <View key={character.name + index} style={{ gap: 4 }}>
          <Type kind="label">{character.name}</Type>
          {!!character.appearance && <Type kind="muted">{character.appearance}</Type>}
        </View>)}
      </Panel>}
      {!user ? <AuthGate detail="Sign in to begin and save your progress." /> : <>
        {error && <Notice text={error} />}
        {feedback && <Notice text={feedback} />}
        <ModelPicker value={setup.provider} change={provider => setSetup(current => ({ ...current, provider }))} />
        <ReplyLengthPicker value={setup.replyLength} change={replyLength => setSetup(current => ({ ...current, replyLength }))} />
        <Button title="Start Story Mode" glyph="book-outline" busy={busy} onPress={() => play('story')} />
        {setupVisible && <RoleplaySetup form={setup} change={setSetup} cast={story.characters} />}
        <Button title={setupVisible ? 'Start Roleplay Mode' : 'Set up Roleplay Mode'} glyph="chatbubbles-outline" tone="secondary" busy={busy} onPress={() => setupVisible ? play('roleplay') : setSetupVisible(true)} />
        <Button title={saved ? 'Remove bookmark' : 'Bookmark story'} glyph={saved ? 'bookmark' : 'bookmark-outline'} tone="secondary" busy={busy} onPress={() => void run(async () => {
          await api('/stories/' + id + '/bookmark', saved ? 'DELETE' : 'POST'); mark(!saved);
        })} />
        {stats && <Panel>
          <Type kind="label">{stats.rating ? 'Rating ' + stats.rating.toFixed(1) + ' · ' + stats.ratings + ' votes' : 'Rate this story'}</Type>
          <Filters values={['1', '2', '3', '4', '5']} selected={String(stats.myRating ?? '')} change={choice => void run(async () => {
            setUpdatedReaction(await api<Reaction>('/community/reactions/' + id, 'PUT', { rating: Number(choice) }));
          })} />
          <Button title={(stats.liked ? 'Liked' : 'Like story') + ' · ' + stats.likes} tone="secondary" glyph={stats.liked ? 'heart' : 'heart-outline'} disabled={busy} onPress={() => void run(async () => {
            setUpdatedReaction(await api<Reaction>('/community/reactions/' + id, 'PUT', { liked: !stats.liked }));
          })} />
        </Panel>}
        {story.owned && <>
          <Button title="Edit story" tone="secondary" glyph="pencil-outline" onPress={() => router.push({ pathname: '/editor', params: { id } })} />
          <Button title="Delete story" tone="ghost" onPress={() => Alert.alert('Delete this story?', 'This removes it from your library and public discovery.', [
            { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void run(async () => { await api('/stories/' + id, 'DELETE'); router.replace('/library'); }) },
          ])} />
        </>}
        {!story.owned && story.remixable && <Button title="Remix story" tone="ghost" onPress={() => void run(async () => {
          const remix = await api<Story>('/stories/' + id + '/remix', 'POST');
          router.replace({ pathname: '/editor', params: { id: remix.id! } });
        })} />}
        {!story.owned && <Button title="Report story" tone="ghost" onPress={() => setReport(report === undefined ? '' : undefined)} />}
        {report !== undefined && <Panel>
          <Field label="Reason for report" multiline value={report} onChangeText={setReport} maxLength={1000} />
          <Button title="Submit report" disabled={report.trim().length < 5} busy={busy} onPress={() => void run(async () => {
            await api('/stories/' + id + '/report', 'POST', { reason: report }); setReport(undefined); Alert.alert('Report received');
          })} />
        </Panel>}
      </>}
    </>}
  </Page>;
}

