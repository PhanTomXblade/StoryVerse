import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View, ScrollView } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AuthGate, Filters, StoryCard } from '../../components/catalog';
import { Busy, Button, colors, Cover, Empty, Field, icon, Notice, Page, row, Tag, Type } from '../../components/ui';
import { useData } from '../../hooks/useData';
import { accountSignInEnabled } from '../../services/account-mode';
import { featured, genres, type Story } from '../../services/types';
import { useAuth } from '../../store/auth';

export default function Explore() {
  const { user } = useAuth();
  const [genre, setGenre] = useState('All');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [feed, setFeed] = useState('Recent');
  const [cached, setCached] = useState<Story[]>([]);
  useEffect(() => {
    if (!accountSignInEnabled) return;
    let mounted = true;
    void AsyncStorage.getItem('storyverse.onboarded').then(value => {
      if (mounted && !value) {
        void AsyncStorage.setItem('storyverse.onboarded', 'yes').catch(() => undefined);
        router.push('/onboarding');
      }
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const params = [feed === 'Trending' && 'scope=trending', feed === 'For you' && 'scope=recommended', genre !== 'All' && 'genre=' + encodeURIComponent(genre), search && 'q=' + encodeURIComponent(search)].filter(Boolean).join('&');
  const { data, error, loading, reload } = useData<Story[]>(user ? '/stories?' + params : null);
  useEffect(() => {
    if (!user) { setCached([]); return; }
    let active = true;
    void AsyncStorage.getItem('storyverse.discovery.' + user.id).then(raw => { if (active && raw) setCached(JSON.parse(raw)); }).catch(() => undefined);
    return () => { active = false; };
  }, [user]);
  useEffect(() => {
    if (user && data && !params) {
      const publicRows = data.filter(story => story.visibility === 'public' && !story.draft).map(({ id, title, genre, cover, description }) => ({ id, title, genre, cover, description, visibility: 'public', draft: false, characters: [] }));
      void AsyncStorage.setItem('storyverse.discovery.' + user.id, JSON.stringify(publicRows)).catch(() => undefined);
    }
  }, [user, data, params]);
  const rows = (data ?? cached).filter(item => item.id !== featured.id && (genre === 'All' || item.genre === genre) && item.title.toLowerCase().includes(search.toLowerCase()));
  const showFeature = (genre === 'All' || genre === featured.genre) && featured.title.toLowerCase().includes(search.toLowerCase());
  return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <Page>
      <View style={[row, { justifyContent: 'space-between' }]}>
        <View style={row}>
          <View style={{ backgroundColor: '#302048', width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}>{icon('sparkles', colors.pale, 17)}</View>
          <Type kind="title" style={{ letterSpacing: -.4 }}>StoryVerse</Type>
        </View>
        {user ? <Tag label={user.name.split(' ')[0]} onPress={() => router.push('/profile')} />
          : accountSignInEnabled && <Tag label="Sign in" onPress={() => router.push('/sign-in')} />}
      </View>
      <View style={{ gap: 2 }}>
        <Type kind="display">Explore</Type>
        <Type kind="muted">Find a world to step into.</Type>
      </View>
      <Field placeholder="Search stories" value={query} maxLength={100} onChangeText={setQuery} returnKeyType="search" />
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {['All', ...genres].map(item => <Tag key={item} label={item} selected={item === genre} onPress={() => setGenre(item)} />)}
      </ScrollView>
      {showFeature && <Animated.View entering={FadeInDown.duration(350)}>
        <Cover id={featured.id} height={320}>
          <View style={{ padding: 19, gap: 9, alignItems: 'flex-start' }}>
            <Type kind="label" style={{ color: colors.pale, letterSpacing: 1.6, fontSize: 11 }}>FEATURED FANTASY</Type>
            <Type kind="display" style={{ fontSize: 31, lineHeight: 35 }}>{featured.title}</Type>
            <Type style={{ color: '#E3DBEE', fontSize: 14, lineHeight: 20, maxWidth: 290 }}>{featured.description}</Type>
            <Button title="Enter story" glyph="arrow-forward" onPress={() => router.push({ pathname: '/story/[id]', params: { id: featured.id! } })} />
          </View>
        </Cover>
      </Animated.View>}
      {!user && !showFeature && <Empty glyph="search" title="No matching stories" />}
      {!user && <AuthGate detail="Sign in to create stories, save progress, and discover published worlds." />}
      {user && <Filters values={['Recent', 'Trending', 'For you']} selected={feed} change={setFeed} />}
      {user && <Type kind="title">{search ? 'Search results' : feed === 'Recent' ? 'Recently published' : feed}</Type>}
      {loading && <Busy />}
      {error && <><Notice text={error} /><Button tone="secondary" title="Retry" onPress={reload} /></>}
      {rows.map(story => <StoryCard key={story.id} story={story} />)}
      {user && !loading && !error && !rows.length && (!showFeature || !params) && <Empty glyph="book-outline" title={params ? 'No matching stories' : 'New worlds are on the way'} />}
    </Page>
  </View>;
}

