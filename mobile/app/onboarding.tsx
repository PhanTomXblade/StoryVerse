import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { View } from 'react-native';
import { Button, colors, Cover, icon, Page, row, Type } from '../components/ui';
import { featured } from '../services/types';
import { accountSignInEnabled } from '../services/account-mode';

export default function Onboarding() {
  function leave(signIn: boolean) {
    void AsyncStorage.setItem('storyverse.onboarded', 'yes').catch(() => undefined);
    if (signIn) router.replace('/sign-in'); else router.replace('/');
  }
  return <Page>
    <Cover id={featured.id} height={320}>
      <View style={{ padding: 21, gap: 8 }}>
        <Type kind="label" style={{ color: colors.pale, letterSpacing: 1.4 }}>STORYVERSE</Type>
        <Type kind="display">Your story starts here</Type>
      </View>
    </Cover>
    <View style={row}>{icon('book-outline')}<Type style={{ flex: 1 }}>Read a branching novel and decide what happens next.</Type></View>
    <View style={row}>{icon('chatbubble-ellipses-outline')}<Type style={{ flex: 1 }}>Talk to the characters, then return to the same scene.</Type></View>
    <Button title="Explore stories" glyph="arrow-forward" onPress={() => leave(false)} />
    {accountSignInEnabled && <Button title="Sign in or create an account" tone="ghost" onPress={() => leave(true)} />}
  </Page>;
}

