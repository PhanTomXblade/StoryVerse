import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Field, Heading, Notice, Page, Panel, Type } from '../components/ui';
import { message } from '../hooks/useData';
import { useAuth } from '../store/auth';

export default function SignIn() {
  const auth = useAuth();
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    setError(''); setBusy(true);
    try {
      await auth.login(register ? 'register' : 'login', { name: name.trim(), email: email.trim(), password });
      if (router.canGoBack()) router.back(); else router.replace('/');
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function google() {
    setBusy(true); setError('');
    try {
      const { GoogleSignin, isSuccessResponse } = await import('@react-native-google-signin/google-signin');
      GoogleSignin.configure({ webClientId: process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID });
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const result = await GoogleSignin.signIn();
      if (!isSuccessResponse(result)) return;
      if (!result.data.idToken) throw new Error('Google did not return an identity token.');
      await auth.login('google', { idToken: result.data.idToken });
      if (router.canGoBack()) router.back(); else router.replace('/');
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <Page>
    <Heading back title={register ? 'Begin your story' : 'Welcome back'} subtitle={register ? 'Create your StoryVerse account.' : 'Sign in to continue your worlds and conversations.'} />
    <Panel>
      {register && <Field label="Display name" value={name} maxLength={60} onChangeText={setName} autoComplete="name" />}
      <Field label="Email" value={email} maxLength={254} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" autoCapitalize="none" />
      <Field label="Password" value={password} maxLength={128} onChangeText={setPassword} secureTextEntry autoComplete={register ? 'new-password' : 'current-password'} />
      {register && <Type kind="muted">Use at least 10 characters.</Type>}
      {error && <Notice text={error} />}
      <Button title={register ? 'Create account' : 'Sign in'} onPress={() => void submit()} busy={busy} disabled={!email.trim() || !password || (register && (!name.trim() || password.length < 10))} />
      {!!process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID && <Button title="Continue with Google" tone="secondary" busy={busy} onPress={() => void google()} />}
      {!register && <Button title="Forgot password?" tone="ghost" onPress={() => router.push('/reset-password')} />}
      <Button title={register ? 'I already have an account' : 'Create an account'} tone="ghost" onPress={() => { setRegister(current => !current); setError(''); }} />
    </Panel>
  </Page>;
}

