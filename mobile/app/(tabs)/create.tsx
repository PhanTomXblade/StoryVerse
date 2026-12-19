import { router } from 'expo-router';
import { View } from 'react-native';
import { AuthGate } from '../../components/catalog';
import { Button, Heading, icon, Page, Panel, row, Type } from '../../components/ui';
import { useAuth } from '../../store/auth';

export default function Create() {
  const { user } = useAuth();
  return <Page>
    <Heading title="Create" subtitle="Start with a spark. Build the rest your way." />
    {user ? <>
      <Panel>
        <View style={row}>{icon('sparkles-outline')}<Type kind="title">Create with AI</Type></View>
        <Type kind="muted">Turn a premise into an editable story, world, and cast.</Type>
        <Button title="Generate a draft" onPress={() => router.push({ pathname: '/editor', params: { section: 'AI draft' } })} />
      </Panel>
      <Panel>
        <View style={row}>{icon('pencil-outline')}<Type kind="title">Create manually</Type></View>
        <Type kind="muted">Write a premise, build a world, and define the characters who live there.</Type>
        <Button title="New story" tone="secondary" onPress={() => router.push('/editor')} />
        <Button title="Build a world" tone="ghost" onPress={() => router.push({ pathname: '/editor', params: { section: 'World' } })} />
        <Button title="Create a character" tone="ghost" onPress={() => router.push({ pathname: '/editor', params: { section: 'Cast' } })} />
      </Panel>
    </> : <AuthGate detail="Sign in to start writing your world and creating its characters." />}
  </Page>;
}

