import { useLocalSearchParams, router } from 'expo-router';
import { Alert } from 'react-native';
import { Image } from 'expo-image';
import { useState } from 'react';
import { AuthGate, StoryCard } from '../../components/catalog';
import { Busy, Button, Heading, Notice, Page, Panel, Type } from '../../components/ui';
import { api } from '../../services/api';
import { message, useData } from '../../hooks/useData';
import { useAuth } from '../../store/auth';
import type { Story } from '../../services/types';

type Creator = { id: string; name: string; avatar?: string; followers: number; isFollowing: boolean; stories: Story[] };

export default function CreatorPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { data, loading, error, reload } = useData<Creator>(user ? '/community/creators/' + id : null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  async function apply(action: 'block' | 'follow', active: boolean) {
    setBusy(true); setFeedback('');
    try {
      await api('/community/creators/' + id + '/' + action, 'PUT', { active });
      if (action === 'block') router.replace('/'); else reload();
    } catch (error) { setFeedback(message(error)); } finally { setBusy(false); }
  }
  return <Page>
    <Heading back title={data?.name ?? 'Creator'} />
    {!user && <AuthGate detail="Sign in to view creator profiles." />}
    {loading && <Busy />}
    {(feedback || error) && <Notice text={feedback || error!} />}
    {data && <Panel>
      {!!data.avatar && <Image source={data.avatar} style={{ width: 70, height: 70, borderRadius: 35 }} cachePolicy="memory-disk" />}
      <Type kind="muted">{data.followers} {data.followers === 1 ? 'follower' : 'followers'}</Type>
      {user?.id !== data.id && <>
        <Button title={data.isFollowing ? 'Unfollow' : 'Follow creator'} busy={busy} onPress={() => void apply('follow', !data.isFollowing)} />
        <Button title="Block creator" tone="ghost" onPress={() => Alert.alert('Block this creator?', 'Your Explore and saved lists will hide their public stories.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Block', style: 'destructive', onPress: () => void apply('block', true) },
        ])} />
      </>}
    </Panel>}
    {data?.stories.map(story => <StoryCard key={story.id} story={story} />)}
  </Page>;
}

