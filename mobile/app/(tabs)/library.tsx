import { useState } from 'react';
import { AuthGate, Filters, SessionCard, StoryCard } from '../../components/catalog';
import { Busy, Button, Empty, Heading, Notice, Page } from '../../components/ui';
import { useData } from '../../hooks/useData';
import type { SessionRow, Story } from '../../services/types';
import { useAuth } from '../../store/auth';

const filters = ['Ongoing', 'My stories', 'Saved', 'Drafts', 'Completed', 'Recently played'];
export default function Library() {
  const { user } = useAuth();
  const [filter, choose] = useState(filters[0]);
  const sessions = ['Ongoing', 'Completed', 'Recently played'].includes(filter);
  const path = sessions ? '/sessions' : '/stories?scope=' + (filter === 'Saved' ? 'saved' : 'owned');
  const { data, error, loading, reload } = useData<(Story | SessionRow)[]>(user ? path : null);
  const rows = (data ?? []).filter(item => {
    if ('storyId' in item && sessions) return filter === 'Recently played' || Boolean(item.ending) === (filter === 'Completed');
    return filter === 'Saved' || Boolean((item as Story).draft) === (filter === 'Drafts');
  });
  return <Page>
    <Heading title="Library" subtitle="Pick up where you left off." />
    {user ? <>
      <Filters values={filters} selected={filter} change={choose} />
      {loading && <Busy />}
      {error && <><Notice text={error} /><Button title="Retry" tone="secondary" onPress={reload} /></>}
      {!loading && !error && rows.length === 0 && <Empty glyph="library-outline" title="Nothing here yet" detail="Create a story or start one from Explore." />}
      {rows.map(item => sessions ? <SessionCard key={item.id} session={item as SessionRow} /> : <StoryCard key={item.id} story={item as Story} />)}
    </> : <AuthGate detail="Keep drafts, saved stories, and reading progress in one place." />}
  </Page>;
}

