import { useState } from 'react';
import { Busy, Button, Empty, Heading, Notice, Page, Panel, Type } from '../components/ui';
import { message, useData } from '../hooks/useData';
import { api } from '../services/api';
import { useAuth } from '../store/auth';

export default function Blocks() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useData<{ id: string; name: string }[]>(user ? '/community/blocks' : null);
  const [pending, setPending] = useState('');
  const [feedback, setFeedback] = useState('');
  async function unblock(id: string) {
    setPending(id); setFeedback('');
    try { await api('/community/creators/' + id + '/block', 'PUT', { active: false }); reload(); }
    catch (error) { setFeedback(message(error)); } finally { setPending(''); }
  }
  return <Page>
    <Heading back title="Blocked creators" />
    {loading && <Busy />}
    {(feedback || error) && <Notice text={feedback || error!} />}
    {data?.length === 0 && <Empty glyph="shield-outline" title="No blocked creators" />}
    {data?.map(creator => <Panel key={creator.id}>
      <Type kind="label">{creator.name}</Type>
      <Button title="Unblock" tone="secondary" disabled={Boolean(pending)} busy={pending === creator.id} onPress={() => void unblock(creator.id)} />
    </Panel>)}
  </Page>;
}

