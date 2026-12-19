import { router, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { AuthGate, Filters } from '../../components/catalog';
import { ModelPicker, ReplyLengthPicker, RoleplaySetup } from '../../components/setup';
import { Busy, Button, colors, Field, Notice, Page, Panel, row, SmallButton, Tag, Type } from '../../components/ui';
import { message, useData } from '../../hooks/useData';
import { api, streamTurn } from '../../services/api';
import { pickPicture } from '../../services/pictures';
import { type Mode, type Session, type Setup, type Turn } from '../../services/types';
import { useAuth } from '../../store/auth';

type Action = 'open' | 'continue' | 'respond' | 'edit' | 'regenerate';
type Submission = { requestId: string; action: Action; text: string; speaker?: string; image?: string };

function Exchange({ turn }: { turn: Turn }) {
  return <View style={{ gap: 12 }}>
    {!!turn.text && <View style={[styles.bubble, styles.mine]}>
      <Type>{turn.text}</Type>
      <Type kind="muted" style={styles.timestamp}>{new Date(turn.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</Type>
    </View>}
    {!!turn.image && <Image source={turn.image} style={{ width: 180, height: 180, alignSelf: 'flex-end', borderRadius: 13 }} cachePolicy="memory-disk" />}
    <View style={turn.mode === 'roleplay' ? [styles.bubble, styles.theirs] : { gap: 6, paddingVertical: 6 }}>
      <Type kind="label" style={{ color: colors.violet }}>{turn.reply.speaker || (turn.mode === 'roleplay' ? 'Roleplay' : turn.reply.scene)}</Type>
      <Type style={turn.mode === 'story' ? styles.prose : undefined}>{turn.reply.text}</Type>
    </View>
  </View>;
}

export default function Play() {
  const { user } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, loading, error: loadError, reload } = useData<Session>(user ? '/sessions/' + id : null);
  const [session, setSession] = useState<Session>();
  const [setup, setSetup] = useState<Setup>();
  const [drafts, setDrafts] = useState<Record<Mode, string>>({ story: '', roleplay: '' });
  const [attachment, setAttachment] = useState('');
  const [pending, setPending] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<Submission>();
  const [speaker, setSpeaker] = useState<string>();
  const [show, setShow] = useState<'play' | 'journal' | 'memory' | 'relationships' | 'setup'>('play');
  const [editing, setEditing] = useState(false);
  const [memory, setMemory] = useState('');
  const [original, setOriginal] = useState<string>();
  const [tail, setTail] = useState(15);
  const scroll = useRef<ScrollView>(null);
  const active = useRef(false);
  const { bottom } = useSafeAreaInsets();
  const currentMode = session?.mode ?? 'story';
  const text = drafts[currentMode];
  function setText(value: string) { setDrafts(current => ({ ...current, [currentMode]: value })); }
  useEffect(() => {
    if (data) { setSession(data); setSetup(data.setup); }
  }, [data]);
  useEffect(() => {
    if (show === 'play') scroll.current?.scrollToEnd({ animated: false });
  }, [show, pending, session?.state.turns.length]);

  async function run(action: () => Promise<void>) {
    if (active.current) return;
    active.current = true; setBusy(true); setError('');
    try { await action(); }
    catch (error) { setError(message(error)); }
    finally { active.current = false; setBusy(false); }
  }
  function submit(action: Action, value = '', { image, previous }: { image?: string; previous?: Submission } = {}) {
    if (!session || active.current) return;
    const request = previous ?? { requestId: randomUUID(), action, text: value, speaker, image };
    setPending(''); setRetry(undefined);
    void run(async () => {
      try {
        const next = await streamTurn<Session>(session.id, { ...request, notify: user?.preferences?.notifications }, delta => setPending(current => current + delta));
        setSession(next); setText(''); if (request.image) setAttachment(''); setEditing(false);
      } catch (error) { setRetry(request); throw error; }
      finally { setPending(''); }
    });
  }
  function switchMode() {
    if (!session) return;
    void run(async () => {
      const next = await api<Session>('/sessions/' + id + '/switch-mode', 'POST', {
        mode: session.mode === 'story' ? 'roleplay' : 'story', setup,
      });
      if (editing) setText('');
      if (next.setup.provider === 'local') setAttachment('');
      setSession(next); setSetup(next.setup); setShow('play'); setEditing(false); setSpeaker(undefined); setRetry(undefined);
    });
  }
  function saveMemory(value: string, previous?: string) {
    void run(async () => {
      setSession(await api<Session>('/sessions/' + id + '/memories', 'PUT', { original: previous, text: value }));
      setOriginal(undefined); setMemory('');
    });
  }

  if (!user || !session) return <Page>
    <SmallButton glyph="arrow-back-outline" label="Go back" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
    {!user ? <AuthGate detail="Sign in to continue your story." /> : loading ? <Busy /> : <><Notice text={loadError || 'Session unavailable.'} /><Button title="Retry" onPress={reload} /></>}
  </Page>;

  const turns = session.state.turns;
  const last = turns.at(-1);
  const inScene = last?.mode === session.mode;
  const roleplay = session.mode === 'roleplay';
  const canAttach = roleplay && session.setup.provider !== 'local';
  const roleCast = session.characters.filter(character => !session.setup.activeCharacters.length || session.setup.activeCharacters.includes(character.name));
  const choices = inScene ? session.state.choices : [];
  const journal = turns.filter(turn => turn.reply.event || (turn.mode === 'story' && turn.text));
  const trimmedText = text.trim();
  const canSend = Boolean(trimmedText || (canAttach && !editing && attachment));
  function sendText() {
    if (!canSend) return;
    const action = editing ? 'edit' : !last ? 'open' : inScene ? 'respond' : 'continue';
    Keyboard.dismiss();
    submit(action, trimmedText, { image: canAttach && !editing ? attachment || undefined : undefined });
  }
  return <Page scroll={false}>
    <View style={styles.header}>
      <View style={row}>
        <SmallButton glyph="arrow-back-outline" label="Go back" onPress={() => router.canGoBack() ? router.back() : router.replace('/library')} />
        <View style={{ flex: 1 }}>
          <Type kind="title" lines={1}>{session.title}</Type>
          <Type kind="muted" lines={1}>{roleplay ? 'Roleplay Mode' : 'Story Mode'} · Chapter {session.chapter}</Type>
        </View>
        <SmallButton glyph="swap-horizontal" label="Switch experience mode" onPress={switchMode} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
        {(['play', 'journal', 'memory', 'relationships', 'setup'] as const).map(tab => <Tag key={tab} label={tab.charAt(0).toUpperCase() + tab.slice(1)} selected={show === tab} onPress={() => setShow(tab)} />)}
      </ScrollView>
    </View>
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={styles.content}>
      {show === 'play' && <>
        {!!session.scene && <Type kind="display" style={{ fontSize: 28, lineHeight: 34 }}>{session.scene}</Type>}
        {turns.length > tail && <Button title="Load older turns" tone="secondary" onPress={() => setTail(tail + 15)} />}
        {turns.slice(-tail).map(turn => <Exchange key={turn.requestId} turn={turn} />)}
        {busy && <Panel>{pending ? <Type style={!roleplay ? styles.prose : undefined}>{pending}</Type> : <Busy />}</Panel>}
        {session.ending && !roleplay && <Panel><Type kind="title">Story complete</Type><Type kind="muted">Ending · {session.ending}</Type></Panel>}
        {!busy && !turns.length && <Panel>
          <Type kind="title">{roleplay ? 'Open the conversation' : 'Begin chapter one'}</Type>
          <Button title={roleplay ? 'Start roleplay' : 'Read opening scene'} glyph="sparkles-outline" onPress={() => submit('open')} />
        </Panel>}
        {!busy && !!turns.length && !inScene && (!session.ending || roleplay) && <Button title="Continue this scene" glyph="arrow-forward" onPress={() => submit('continue')} />}
        {!busy && inScene && !roleplay && !session.ending && choices.map((choice, index) => <Button key={choice + index} title={choice} tone="secondary" glyph="arrow-forward" onPress={() => submit('respond', choice)} />)}
        {!busy && inScene && <View style={[row, { flexWrap: 'wrap' }]}>
          <Button title="Regenerate" tone="ghost" glyph="refresh-outline" onPress={() => submit('regenerate')} />
          {roleplay && !!last?.text && <Button title="Edit last message" tone="ghost" glyph="pencil-outline" onPress={() => { setEditing(true); setText(last.text); }} />}
        </View>}
      </>}
      {show === 'journal' && <>
        <Type kind="title">Story journal</Type>
        {!journal.length && <Type kind="muted">Your decisions and major events will appear here.</Type>}
        {journal.map(turn => <Panel key={turn.requestId}>
          <Type kind="label">{turn.reply.scene}</Type>
          {!!turn.reply.event && <Type>{turn.reply.event}</Type>}
          {turn.mode === 'story' && !!turn.text && <Type kind="muted">Decision · {turn.text}</Type>}
          {turn.reply.deltas.map((delta, index) => <Type kind="muted" key={index}>{delta.character} · {delta.attribute} {delta.amount > 0 ? '+' : ''}{delta.amount} · {delta.reason}</Type>)}
        </Panel>)}
      </>}
      {show === 'memory' && <>
        <Type kind="title">Session memories</Type>
        {session.memories.map(fact => <Panel key={fact}>
          <Type>{fact}</Type>
          <View style={row}><Button title="Edit" tone="secondary" onPress={() => { setOriginal(fact); setMemory(fact); }} />
            <Button title="Delete" tone="ghost" disabled={busy} onPress={() => saveMemory('', fact)} /></View>
        </Panel>)}
        <Field label={original ? 'Edit memory' : 'Add a memory'} value={memory} onChangeText={setMemory} multiline maxLength={500} />
        <Button title="Save memory" busy={busy} disabled={!memory.trim()} onPress={() => saveMemory(memory, original)} />
      </>}
      {show === 'relationships' && <>
        <Type kind="title">Relationships</Type>
        {Object.entries(session.state.relationships).map(([name, values]) => <Panel key={name}>
          <Type kind="title">{name}</Type>
          {Object.entries(values).map(([label, value]) => <View key={label} style={[row, { justifyContent: 'space-between' }]}>
            <Type style={{ textTransform: 'capitalize' }}>{label}</Type><Type kind="muted">{value}/100</Type>
          </View>)}
        </Panel>)}
      </>}
      {show === 'setup' && setup && <>
        <ModelPicker value={setup.provider} change={provider => setSetup({ ...setup, provider })} />
        <ReplyLengthPicker value={setup.replyLength} change={replyLength => setSetup({ ...setup, replyLength })} />
        <RoleplaySetup form={setup} change={setSetup} cast={session.characters} />
        <Button title="Save setup" busy={busy} onPress={() => void run(async () => {
          const next = await api<Session>('/sessions/' + id + '/switch-mode', 'POST', { mode: session.mode, setup });
          setSession(next); setSetup(next.setup);
          if (next.setup.provider === 'local') setAttachment('');
          if (next.setup.provider !== session.setup.provider) setRetry(undefined);
          setSpeaker(undefined); setShow('play');
        })} />
        <Button title={roleplay ? 'Switch to Story Mode' : 'Switch to Roleplay Mode'} tone="secondary" onPress={switchMode} disabled={busy} />
        <Button title="Delete session" tone="ghost" disabled={busy} onPress={() => Alert.alert('Delete this session?', 'Its messages, memories, and journal will be removed.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void run(async () => {
            await api('/sessions/' + id, 'DELETE'); router.replace('/library');
          }) },
        ])} />
      </>}
      {error && <Notice text={error} />}
      {retry && <Button title="Retry turn" tone="secondary" disabled={busy} onPress={() => submit(retry.action, retry.text, { previous: retry })} />}
    </ScrollView>
    {show === 'play' && (roleplay || !session.ending) && <View style={[styles.composer, { paddingBottom: Math.max(bottom, 12) }]}>
      {roleplay && !!roleCast.length && <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        <Tag label="Auto" selected={!speaker} onPress={() => setSpeaker(undefined)} />
        {roleCast.map(character => <Tag key={character.name} label={character.name} selected={speaker === character.name} onPress={() => setSpeaker(character.name)} />)}
      </ScrollView>}
      {canAttach && !!attachment && <Tag label="Image attached · Remove" onPress={() => setAttachment('')} />}
      <View style={[row, { alignItems: 'flex-end' }]}>
        {canAttach && !editing && <SmallButton glyph="attach-outline" label="Attach a photo" onPress={() => void run(async () => {
          const url = await pickPicture(); if (url) setAttachment(url);
        })} />}
        <View style={{ flex: 1 }}><Field
          accessibilityLabel={roleplay ? 'Roleplay message' : 'Story action or dialogue'}
          placeholder={editing ? 'Revise your message…' : roleplay ? 'Say or do something…' : 'Write an action or dialogue…'}
          value={text} onChangeText={setText} editable={!busy} multiline maxLength={4000} style={{ minHeight: 46, maxHeight: 120 }}
        /></View>
        <Button title={editing ? 'Save' : 'Send'} disabled={!canSend} busy={busy} onPress={sendText} />
      </View>
    </View>}
  </Page>;
}

const styles = StyleSheet.create({
  header: { gap: 12, padding: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  content: { padding: 16, paddingBottom: 28, gap: 14 },
  composer: { gap: 8, padding: 12, paddingBottom: 26, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.bg },
  bubble: { maxWidth: '88%', padding: 13, borderRadius: 17, gap: 4 },
  mine: { alignSelf: 'flex-end', backgroundColor: '#352257' },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.panel },
  timestamp: { fontSize: 11, alignSelf: 'flex-end' },
  prose: { fontFamily: 'serif', fontSize: 19, lineHeight: 30, color: '#E8E1F1' },
});

