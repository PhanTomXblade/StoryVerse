import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useAuth } from '../store/auth';
import { accountSignInEnabled } from '../services/account-mode';
import type { SessionRow, Story } from '../services/types';
import { Busy, Button, Cover, Notice, Panel, Tag, Type, colors, icon, row } from './ui';

export function StoryCard({ story }: { story: Story }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={story.title} onPress={() => router.push({ pathname: '/story/[id]', params: { id: story.id! } })}>
    <Cover id={story.id} url={story.cover} height={142}>
      <View style={{ padding: 14, gap: 3 }}>
        <Type kind="label" style={{ color: colors.violet, fontSize: 12 }}>{story.genre.toUpperCase()}</Type>
        <Type kind="title" lines={2}>{story.title}</Type>
      </View>
    </Cover>
  </Pressable>;
}
export function SessionCard({ session }: { session: SessionRow }) {
  return <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/play/[id]', params: { id: session.id } })}>
    <Panel style={row}>
      {icon(session.mode === 'story' ? 'book-outline' : 'chatbubble-ellipses-outline')}
      <View style={{ flex: 1, gap: 2 }}>
        <Type kind="label">{session.title}</Type>
        <Type kind="muted" lines={1}>{session.ending ? 'Completed' : session.scene || 'Chapter ' + session.chapter}</Type>
      </View>
      {icon('chevron-forward', colors.quiet, 17)}
    </Panel>
  </Pressable>;
}
export function AuthGate({ detail }: { detail: string }) {
  const { busy, connectionError, reconnect } = useAuth();
  if (!accountSignInEnabled) return <Panel>
    {busy ? <Busy /> : <>
      {!!connectionError && <Notice text={connectionError} />}
      <Button title="Connect to StoryVerse" glyph="refresh-outline" onPress={() => void reconnect().catch(() => undefined)} />
    </>}
  </Panel>;
  return <Panel>
    <Type kind="title">Make it yours</Type><Type kind="muted">{detail}</Type>
    <Button title="Sign in" glyph="arrow-forward" busy={busy} onPress={() => router.push('/sign-in')} />
  </Panel>;
}
export function Filters({ values, selected, change }: { values: readonly string[]; selected: string; change: (value: string) => void }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
    {values.map(value => <Tag key={value} label={value} selected={selected === value} onPress={() => change(value)} />)}
  </View>;
}

