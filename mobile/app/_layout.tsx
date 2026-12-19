import '../global.css';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { colors } from '../components/ui';
import { accountSignInEnabled } from '../services/account-mode';
import { AuthProvider } from '../store/auth';

export default function Root() {
  useEffect(() => {
    if (!process.env.EXPO_PUBLIC_EAS_PROJECT_ID) return;
    let disposed = false;
    let subscription: { remove: () => void } | undefined;
    const openSession = (value: unknown) => {
      if (typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)) router.push({ pathname: '/play/[id]', params: { id: value } });
    };
    void import('expo-notifications').then(async notifications => {
      if (disposed) return;
      subscription = notifications.addNotificationResponseReceivedListener(response => openSession(response.notification.request.content.data?.sessionId));
      const previous = await notifications.getLastNotificationResponseAsync();
      if (previous && !disposed) {
        openSession(previous.notification.request.content.data?.sessionId);
        await notifications.clearLastNotificationResponseAsync();
      }
    }).catch(() => undefined);
    return () => { disposed = true; subscription?.remove(); };
  }, []);
  return <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
    <AuthProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right', navigationBarColor: colors.bg }}>
        <Stack.Protected guard={accountSignInEnabled}>
          <Stack.Screen name="sign-in" />
          <Stack.Screen name="reset-password" />
        </Stack.Protected>
      </Stack>
    </AuthProvider>
  </GestureHandlerRootView>;
}

