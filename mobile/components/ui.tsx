import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { type ComponentProps, type PropsWithChildren } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { featured } from '../services/types';

export const colors = { bg: '#101014', panel: '#1B1B25', raised: '#222230', line: '#2D2D39', text: '#F9F7FF', muted: '#ACABBC', quiet: '#858295', violet: '#B899FF', primary: '#7C3AED', pale: '#E7DAFF', danger: '#FFA7B4' };
export type IconName = ComponentProps<typeof Ionicons>['name'];
export const gap = { sm: 8, md: 12, lg: 18, xl: 24 };
export const icon = (name: IconName, color = colors.violet, size = 20) => <Ionicons name={name} size={size} color={color} />;

export function Type({ children, kind = 'body', style, lines }: PropsWithChildren<{
  kind?: 'body' | 'display' | 'title' | 'label' | 'muted'; style?: StyleProp<TextStyle>; lines?: number;
}>) {
  return <Text numberOfLines={lines} style={[styles[kind], style]}>{children}</Text>;
}

export function Page({ children, scroll = true }: PropsWithChildren<{ scroll?: boolean }>) {
  return <SafeAreaView edges={['top', 'left', 'right']} style={styles.page}>
    {scroll ? <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>{children}</ScrollView> : children}
  </SafeAreaView>;
}
export function Heading({ title, subtitle, back }: { title: string; subtitle?: string; back?: boolean }) {
  return <View style={{ gap: 7 }}>
    {back && <SmallButton glyph="arrow-back-outline" label="Go back" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />}
    <Type kind="display">{title}</Type>
    {subtitle && <Type kind="muted">{subtitle}</Type>}
  </View>;
}
export function SmallButton({ glyph, label, onPress }: { glyph: IconName; label: string; onPress: () => void }) {
  return <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={onPress} style={styles.small}>{icon(glyph, colors.text, 19)}</Pressable>;
}
export function Button({ title, onPress, glyph, tone = 'primary', disabled, busy, style }: {
  title: string; onPress: () => void; glyph?: IconName; tone?: 'primary' | 'secondary' | 'ghost'; disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle>;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled || busy), busy }} onPress={onPress} disabled={disabled || busy}
    android_ripple={{ color: '#FFFFFF24' }}
    style={[styles.button, tone === 'primary' && styles.primary, tone === 'secondary' && styles.secondary, disabled && { opacity: .65 }, style]}>
    {busy ? <ActivityIndicator color={colors.text} size="small" /> : glyph && icon(glyph, tone === 'ghost' ? colors.violet : colors.text, 18)}
    <Type kind="label" style={{ flexShrink: 1, textAlign: 'center', color: tone === 'ghost' ? colors.violet : colors.text }}>{title}</Type>
  </Pressable>;
}
export function Field({ label, ...props }: TextInputProps & { label?: string }) {
  return <View style={{ gap: 6 }}>
    {label && <Type kind="label">{label}</Type>}
    <TextInput accessibilityLabel={label ?? props.placeholder} placeholderTextColor={colors.quiet} selectionColor={colors.violet}
      {...props} style={[styles.input, props.multiline && styles.multiline, props.style]} />
  </View>;
}
export function Panel({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return <View style={[styles.panel, style]}>{children}</View>;
}
export function Notice({ text }: { text: string }) {
  return <Text accessibilityLiveRegion="polite" style={styles.error}>{text}</Text>;
}
export function Empty({ glyph, title, detail }: { glyph: IconName; title: string; detail?: string }) {
  return <Panel style={{ alignItems: 'center', paddingVertical: 28 }}>
    {icon(glyph, colors.violet, 27)}<Type kind="title" style={{ textAlign: 'center' }}>{title}</Type>
    {detail && <Type kind="muted" style={{ textAlign: 'center' }}>{detail}</Type>}
  </Panel>;
}
export function Busy() { return <ActivityIndicator size="small" color={colors.violet} accessibilityLabel="Loading" />; }

export function Cover({ id, url, children, height = 150 }: PropsWithChildren<{ id?: string; url?: string; height?: number }>) {
  const source = url || (id === featured.id ? require('../assets/hollow-crown.png') : undefined);
  return <View style={[styles.cover, { height }]}>
    {source && <Image source={source} style={StyleSheet.absoluteFillObject} contentFit="cover" contentPosition={{ left: '50%', top: '42%' }} cachePolicy="memory-disk" transition={160} />}
    <LinearGradient colors={source ? ['#10101400', '#100D1DEB'] : ['#302048', '#14131D']} style={StyleSheet.absoluteFillObject} />
    {children}
  </View>;
}
export function Tag({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  return <Pressable accessibilityRole={onPress ? 'button' : undefined} accessibilityState={onPress ? { selected } : undefined} onPress={onPress}
    style={[styles.tag, selected && { backgroundColor: '#372254', borderColor: '#64438D' }]}>
    <Type kind="label" style={{ color: selected ? colors.pale : colors.muted, fontSize: 13 }}>{label}</Type>
  </Pressable>;
}
export const row = { flexDirection: 'row', alignItems: 'center', gap: 10 } satisfies ViewStyle;

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 20, paddingTop: 15, paddingBottom: 38, gap: 19 },
  display: { color: colors.text, fontFamily: 'serif', fontSize: 35, lineHeight: 42, letterSpacing: -.7 },
  title: { color: colors.text, fontSize: 19, fontWeight: '700', lineHeight: 25 },
  body: { color: colors.text, fontSize: 15, lineHeight: 23 },
  label: { color: colors.text, fontSize: 14, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  small: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, height: 44, width: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, overflow: 'hidden', minHeight: 45, paddingHorizontal: 15, paddingVertical: 10 },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.raised, borderWidth: 1, borderColor: colors.line },
  input: { minHeight: 48, color: colors.text, fontSize: 15, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 13, paddingHorizontal: 14, paddingVertical: 11 },
  multiline: { minHeight: 82, textAlignVertical: 'top' },
  panel: { padding: 15, gap: 10, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 17 },
  error: { color: colors.danger, lineHeight: 20, fontSize: 14 },
  cover: { overflow: 'hidden', borderRadius: 22, backgroundColor: '#242035', justifyContent: 'flex-end' },
  tag: { minHeight: 36, paddingHorizontal: 13, paddingVertical: 7, justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 20, backgroundColor: colors.panel },
});

