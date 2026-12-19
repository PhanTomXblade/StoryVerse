import { AuthGate, SessionCard } from '../../components/catalog';
import { Busy, Button, Empty, Heading, Notice, Page } from '../../components/ui';
import { useData } from '../../hooks/useData';
import type { SessionRow } from '../../services/types';
import { useAuth } from '../../store/auth';

export default function Chats() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useData<SessionRow[]>(user ? '/sessions' : null);
  const rows = data?.filter(item => item.hasRoleplay) ?? [];
  return <Page>
    <Heading title="Chats" subtitle="Return to your character conversations." />
    {user ? <>
      {loading && <Busy />}
      {error && <><Notice text={error} /><Button title="Retry" tone="secondary" onPress={reload} /></>}
      {!error && !loading && rows.length === 0 && <Empty glyph="chatbubbles-outline" title="No active roleplays" detail="Open a story and choose Roleplay Mode to start a conversation." />}
      {rows.map(item => <SessionCard key={item.id} session={item} />)}
    </> : <AuthGate detail="Sign in to keep your characters and conversations with you." />}
  </Page>;
}

