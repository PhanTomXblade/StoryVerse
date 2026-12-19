import { api } from './api';

export async function configurePush(enabled: boolean) {
  if (!enabled) { await api('/notifications/device', 'DELETE'); return; }
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  if (!projectId) throw new Error('Push notifications are unavailable in this build.');
  const notifications = await import('expo-notifications');
  await notifications.setNotificationChannelAsync('stories', {
    name: 'Story updates', importance: notifications.AndroidImportance.DEFAULT,
  });
  const permission = await notifications.requestPermissionsAsync();
  if (!permission.granted) throw new Error('Allow notifications in Android settings to enable story updates.');
  const token = await notifications.getExpoPushTokenAsync({ projectId });
  await api('/notifications/device', 'POST', { token: token.data });
}

