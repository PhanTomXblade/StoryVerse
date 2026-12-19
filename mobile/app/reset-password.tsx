import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Field, Heading, Notice, Page, Panel, Type } from '../components/ui';
import { message } from '../hooks/useData';
import { api } from '../services/api';

export default function ResetPassword() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    setBusy(true); setError('');
    try {
      if (sent) {
        await api('/auth/reset-password', 'POST', { email: email.trim(), code, password });
        router.replace('/sign-in');
      } else {
        await api('/auth/forgot-password', 'POST', { email: email.trim() });
        setSent(true);
      }
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <Page>
    <Heading title="Reset password" back />
    <Panel>
      <Field label="Email" keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={email} onChangeText={setEmail} editable={!sent} />
      {sent && <>
        <Type kind="muted">If a password account exists, a reset code has been sent to that address.</Type>
        <Field label="Reset code" autoCapitalize="none" value={code} onChangeText={setCode} maxLength={32} />
        <Field label="New password" secureTextEntry autoComplete="new-password" value={password} onChangeText={setPassword} maxLength={128} />
      </>}
      {error && <Notice text={error} />}
      <Button title={sent ? 'Set new password' : 'Email reset code'} busy={busy} disabled={!email.trim() || (sent && (code.length !== 32 || password.length < 10))} onPress={() => void submit()} />
      {sent && <Button title="Use a different email" tone="ghost" onPress={() => { setSent(false); setCode(''); }} />}
    </Panel>
  </Page>;
}

