import { Image } from 'expo-image';
import { useState } from 'react';
import { Alert, Linking, Share } from 'react-native';
import { AuthGate } from '../components/catalog';
import { Busy, Button, Empty, Heading, Notice, Page, Panel, Type } from '../components/ui';
import { message, useData } from '../hooks/useData';
import { api } from '../services/api';
import type { GeneratedImage } from '../services/types';
import { useAuth } from '../store/auth';

export default function Gallery() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useData<GeneratedImage[]>(user ? '/images' : null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function run(action: () => Promise<void>) {
    setBusy(true); setFeedback('');
    try { await action(); } catch (error) { setFeedback(message(error)); } finally { setBusy(false); }
  }
  return <Page>
    <Heading back title="Image gallery" subtitle="View images saved to your account." />
    {!user ? <AuthGate detail="Sign in to view your saved images." /> : <>
      {loading && <Busy />}
      {(error || feedback) && <Notice text={feedback || error!} />}
      {!loading && !error && !data?.length && <Empty glyph="images-outline" title="No images yet" />}
      {data?.map(image => <Panel key={image._id}>
        <Image source={image.url} accessibilityLabel={image.prompt} style={{ width: '100%', aspectRatio: 1, borderRadius: 12 }} cachePolicy="memory-disk" />
        <Type>{image.prompt}</Type>
        <Button title="View full image" tone="secondary" onPress={() => void run(() => Linking.openURL(image.url))} />
        <Button title="Share image link" tone="secondary" onPress={() => void run(async () => { await Share.share({ message: image.url }); })} />
        <Button title="Remove image" tone="ghost" disabled={busy} onPress={() => Alert.alert('Remove this image?', 'Any stories using its URL will lose the image.', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void run(async () => { await api('/images/' + image._id, 'DELETE'); reload(); }) },
        ])} />
      </Panel>)}
    </>}
  </Page>;
}

