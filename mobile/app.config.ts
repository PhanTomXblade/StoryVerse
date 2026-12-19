import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const variant = process.env.APP_VARIANT;
  const localPreview = variant === 'development';
  if (variant === 'standalone') {
    let endpoint: URL | undefined;
    try { endpoint = new URL(process.env.EXPO_PUBLIC_API_URL ?? ''); }
    catch { /* handled below with the configuration error */ }
    if (endpoint?.protocol !== 'https:' || !endpoint.pathname.replace(/\/$/, '').endsWith('/api') ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error('Set EXPO_PUBLIC_API_URL to the hosted HTTPS address ending in /api before building a standalone APK.');
    }
  }

  return {
    ...config,
    name: 'StoryVerse',
    slug: 'storyverse',
    extra: { ...config.extra, localPreview },
    android: {
      ...config.android,
      ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
    },
    plugins: [
      ...(config.plugins ?? []),
      ...((localPreview || variant === 'standalone')
        ? [['expo-build-properties', { android: { usesCleartextTraffic: localPreview } }] as [string, object]]
        : []),
    ],
  };
};

