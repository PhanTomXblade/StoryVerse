import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { AuthGate } from '../components/catalog';
import { Busy, Button, colors, Empty, Field, Heading, Notice, Page, Panel, row, Tag, Type } from '../components/ui';
import { message, useData } from '../hooks/useData';
import { api, localDevelopment } from '../services/api';
import { useAuth } from '../store/auth';

type Meter = { limit: number | null; remaining: number | null; reset: string | null };
type Limits = { model: string; checkedAt: string; requests: Meter; tokens: Meter };
type Entry = { id: string; label: string; suffix: string; requests: number; legacy?: boolean; limits: Limits | null; lastUsedAt?: string | null };
type Keyring = { keys: Entry[]; activeId: string | null; serverKeyAvailable: boolean; serverKeySuffix?: string | null; serverKeySuffixes?: string[] };

function Limit({ title, meter }: { title: string; meter: Meter }) {
  if (meter.limit === null && meter.remaining === null) return null;
  const details = [
    meter.remaining !== null && meter.remaining.toLocaleString() + ' remaining',
    meter.limit !== null && meter.limit.toLocaleString() + ' limit',
    meter.reset && 'reset ' + meter.reset + ' after check',
  ].filter(Boolean).join(' · ');
  return <View style={{ gap: 2 }}><Type kind="label">{title}</Type><Type kind="muted">{details}</Type></View>;
}

export default function ApiKeys() {
  const { user } = useAuth();
  const [working, setWorking] = useState('');
  const { data, error: loadError, loading, reload } = useData<Keyring>(user ? '/api-keys' : null, working ? undefined : 5000);
  const [ring, setRing] = useState<Keyring>();
  const [editor, setEditor] = useState<{ id?: string; label: string }>();
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  useEffect(() => { if (data) setRing(data); }, [data]);
  useFocusEffect(useCallback(() => () => {
    setKey('');
    setEditor(undefined);
  }, []));

  async function submit(action: string, path: string, method: string, body?: object, done?: () => void) {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(action);
    setError('');
    try {
      setRing(await api<Keyring>('/api-keys' + path, method, body));
      done?.();
    } catch (error) {
      setError(message(error));
      if (action.startsWith('check:')) reload();
    } finally {
      setWorking('');
      inFlight.current = false;
    }
  }

  const close = () => { setEditor(undefined); setKey(''); };
  const serverSuffixes = ring?.serverKeySuffixes ?? (ring?.serverKeySuffix ? [ring.serverKeySuffix] : []);
  const serverLabel = serverSuffixes.length > 1 ? 'StoryVerse server keys' : 'StoryVerse server key';
  return <Page>
    <Heading back title="API Keys" subtitle="Manage the Groq keys StoryVerse uses for your account." />
    {!user ? <AuthGate detail="Sign in to manage API keys." /> : <>
      {loading && !ring && <Busy />}
      {loadError && <><Notice text={loadError} /><Button title="Retry" tone="secondary" onPress={reload} /></>}
      {ring && <>
        <Panel>
          <Type kind="label">Preferred key</Type>
          <Type>{ring.keys.find(entry => entry.id === ring.activeId)?.label ?? (ring.serverKeyAvailable ? serverLabel : 'Choose an API key')}</Type>
          <Type kind="muted">{localDevelopment && serverSuffixes.length
            ? (serverSuffixes.length === 1 ? '1 key from backend/.env' : serverSuffixes.length + ' keys from backend/.env')
            : ring.serverKeyAvailable
            ? (serverSuffixes.length > 1 ? 'Server keys · ' : 'Server key · ') + (serverSuffixes.map(suffix => '•••• ' + suffix).join(', ') || 'configured')
            : 'Server key is unavailable.'}</Type>
          {ring.activeId && <Type kind="muted">StoryVerse tries your other saved Groq keys automatically if this key is rejected or rate-limited.</Type>}
          {ring.activeId && <Button title={ring.serverKeyAvailable ? (serverSuffixes.length > 1 ? 'Use server keys only' : 'Use server key only') : 'Disable personal keys'}
            tone="secondary" disabled={Boolean(working)} onPress={() => void submit('active', '/active', 'PUT', { keyId: null })} />}
        </Panel>
        {localDevelopment && !!serverSuffixes.length && <View style={{ gap: 10 }}>
          <Type kind="title">Development server keys</Type>
          {serverSuffixes.map((suffix, index) => <Panel key={index + ':' + suffix} style={row}>
            <View style={{ flex: 1, gap: 4 }}>
              <Type kind="label">Server key {index + 1}</Type>
              <Type kind="muted">•••• {suffix}</Type>
            </View>
            {!ring.activeId && <Tag label={index === 0 ? 'First' : 'Backup'} selected={index === 0} />}
          </Panel>)}
        </View>}
        {editor ? <Panel>
          <Type kind="title">{editor.id ? 'Edit API key' : 'Add Groq API key'}</Type>
          <Field label="Key name" maxLength={48} value={editor.label} editable={!working} onChangeText={label => setEditor({ ...editor, label })} />
          <Field label={editor.id ? 'Replacement API key (optional)' : 'Groq API key'} placeholder="gsk_…" value={key}
            onChangeText={setKey} editable={!working} autoCapitalize="none" autoCorrect={false} secureTextEntry maxLength={512}
            autoComplete="off" importantForAutofill="no" />
          <Button title="Save key" busy={working === 'save'} disabled={!editor.label.trim() || (!editor.id && !key.trim())} onPress={() => void submit(
            'save', editor.id ? '/' + editor.id : '', editor.id ? 'PATCH' : 'POST',
            { label: editor.label.trim(), ...(key.trim() ? { apiKey: key.trim() } : {}) }, close,
          )} />
          <Button title="Cancel" tone="ghost" disabled={Boolean(working)} onPress={close} />
        </Panel> : <Button title="Add API key" glyph="add-outline" disabled={Boolean(working)} onPress={() => { setEditor({ label: '' }); setKey(''); }} />}
        {!!error && <Notice text={error} />}
        {ring.keys.length === 0 && !editor && !(localDevelopment && serverSuffixes.length) && <Empty glyph="key-outline" title="No personal keys yet" />}
        {ring.keys.map(entry => <Panel key={entry.id}>
          <View style={[row, { justifyContent: 'space-between' }]}>
            <View style={{ flex: 1 }}><Type kind="title">{entry.label}</Type><Type kind="muted">•••• {entry.suffix}</Type></View>
            {!entry.legacy && ring.activeId && <Tag label={entry.id === ring.activeId ? 'Preferred' : 'Backup'} selected={entry.id === ring.activeId} />}
          </View>
          {entry.legacy ? <Type kind="muted">Previous provider. Edit this entry to replace it with a Groq key.</Type>
            : <Type kind="muted">StoryVerse requests · {entry.requests.toLocaleString()}</Type>}
          {!!entry.lastUsedAt && <Type kind="muted">Last used for AI · {new Date(entry.lastUsedAt).toLocaleString()}</Type>}
          {!entry.legacy && (entry.limits ? <>
            <Type kind="label" style={{ color: colors.violet }}>{entry.limits.model}</Type>
            <Type kind="muted">Last reported {new Date(entry.limits.checkedAt).toLocaleString()}</Type>
            <Limit title="Requests per day" meter={entry.limits.requests} />
            <Limit title="Tokens per minute" meter={entry.limits.tokens} />
          </> : <Type kind="muted">Groq has yet to report limits for this key.</Type>)}
          {!entry.legacy && <Button title="Check provider limits" tone="secondary" busy={working === 'check:' + entry.id} disabled={Boolean(working)}
            onPress={() => Alert.alert('Check Groq limits?', 'This sends one short request with this key. Groq may bill it.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Check limits', onPress: () => void submit('check:' + entry.id, '/' + entry.id + '/limits', 'POST') },
            ])} />}
          <View style={[row, { flexWrap: 'wrap' }]}>
            {!entry.legacy && entry.id !== ring.activeId && <Button title="Use first" tone="secondary" disabled={Boolean(working)}
              onPress={() => void submit('active', '/active', 'PUT', { keyId: entry.id })} />}
            <Button title="Edit" tone="ghost" disabled={Boolean(working)} onPress={() => { setEditor({ id: entry.id, label: entry.label }); setKey(''); }} />
            <Button title="Remove" tone="ghost" disabled={Boolean(working)} onPress={() => Alert.alert(
              'Remove this API key?', 'This removes the saved key from StoryVerse.',
              [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void submit('delete', '/' + entry.id, 'DELETE', undefined, close) }],
            )} />
          </View>
        </Panel>)}
        <Type kind="muted">Limits are snapshots for the displayed model and may be shared across your Groq organization. See GroqCloud for billing.</Type>
      </>}
    </>}
  </Page>;
}
