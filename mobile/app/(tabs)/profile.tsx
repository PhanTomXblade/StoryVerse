import { router } from 'expo-router';
import { Alert, Switch, View } from 'react-native';
import { useState } from 'react';
import { AuthGate } from '../../components/catalog';
import { Button, colors, Field, Heading, icon, Notice, Page, Panel, row, Type } from '../../components/ui';
import { message } from '../../hooks/useData';
import { accountSignInEnabled } from '../../services/account-mode';
import { api, type User } from '../../services/api';
import { configurePush } from '../../services/notifications';
import { pickPicture } from '../../services/pictures';
import { useAuth } from '../../store/auth';

export default function Profile() {
  const { user, logout, update, reconnect } = useAuth();
  const [name, setName] = useState<string>();
  const [avatar, setAvatar] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    setError(''); setBusy(true);
    try { await action(); } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  function save(changes: object) {
    void run(async () => update(await api<User>('/auth/me', 'PATCH', changes)));
  }
  return <Page>
    <Heading title="Profile" />
    {error && <Notice text={error} />}
    {!user ? <>
      <AuthGate detail="Manage your profile and your generated images." />
      {accountSignInEnabled && <Button title="Restore previous session" tone="secondary" busy={busy} onPress={() => void run(reconnect)} />}
    </> : <>
      <Panel>
        <View style={row}>{icon('person-circle-outline', colors.violet, 30)}<View style={{ flex: 1 }}><Type kind="title">{user.name}</Type>{accountSignInEnabled && !!user.email && <Type kind="muted">{user.email}</Type>}</View></View>
        <Field label="Display name" value={name ?? user.name} onChangeText={setName} maxLength={60} />
        <Field label="Profile picture URL" value={avatar ?? user.avatar ?? ''} onChangeText={setAvatar} autoCapitalize="none" />
        <Button title="Upload profile picture" tone="secondary" glyph="image-outline" busy={busy} onPress={() => void run(async () => {
          const picture = await pickPicture(); if (picture) setAvatar(picture);
        })} />
        <Button title="Take profile picture" tone="ghost" glyph="camera-outline" busy={busy} onPress={() => void run(async () => {
          const picture = await pickPicture(true); if (picture) setAvatar(picture);
        })} />
        <Button title="Save profile" tone="secondary" busy={busy} disabled={!(name ?? user.name).trim()} onPress={() => save({ name: name ?? user.name, avatar: avatar ?? user.avatar ?? '' })} />
      </Panel>
      <Panel>
        <Type kind="title">Image credits</Type>
        <Type kind="muted">{user.imageCredits} available</Type>
        <Button title="Image gallery" glyph="images-outline" tone="secondary" onPress={() => router.push('/gallery')} />
      </Panel>
      <Button title="Subscription" tone="secondary" glyph="diamond-outline" onPress={() => router.push('/subscription')} />
      <Button title="API Keys" tone="secondary" glyph="key-outline" onPress={() => router.push('/api-keys')} />
      <Panel>
        <Type kind="title">Privacy</Type>
        <View style={[row, { justifyContent: 'space-between' }]}>
          <Type>Private profile</Type>
          <Switch accessibilityLabel="Private profile" disabled={busy} value={user.preferences?.privateProfile ?? false} onValueChange={privateProfile => save({ preferences: { notifications: user.preferences?.notifications ?? false, privateProfile } })} thumbColor={colors.violet} />
        </View>
        {!!process.env.EXPO_PUBLIC_EAS_PROJECT_ID && <View style={[row, { justifyContent: 'space-between' }]}>
          <Type>Story notifications</Type>
          <Switch accessibilityLabel="Story notifications" disabled={busy} value={user.preferences?.notifications ?? false} onValueChange={enabled => void run(async () => {
            await configurePush(enabled); update(await api<User>('/auth/me'));
          })} thumbColor={colors.violet} />
        </View>}
        <Button title="Blocked creators" tone="ghost" onPress={() => router.push('/blocks')} />
      </Panel>
      {accountSignInEnabled && <Button title="Sign out" tone="secondary" onPress={() => void run(async () => { await logout(); setName(undefined); setAvatar(undefined); router.replace('/'); })} />}
      <Button title={user.guest ? 'Delete saved data' : 'Delete account'} tone="ghost" disabled={busy} onPress={() => Alert.alert(user.guest ? 'Delete your saved data?' : 'Delete your account?', 'Your stories, conversations, and saved progress will be removed.', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void run(async () => { await api('/auth/me', 'DELETE'); await logout(); setName(undefined); setAvatar(undefined); router.replace('/'); }) },
      ])} />
    </>}
  </Page>;
}

