import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
export const colors = { ink: '#132D32', muted: '#506569', teal: '#006B5E', pale: '#E6F3EE', bg: '#F5F7F3', line: '#D5DFD9', danger: '#9C3029' };
export function Button({ title, onPress, secondary = false, disabled = false, busy = false, hint }: { title: string; hint?: string; onPress: () => void; secondary?: boolean; disabled?: boolean; busy?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={hint} accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={onPress} style={({ pressed }) => [s.button, secondary && s.secondary, (disabled || busy) && { opacity: .55 }, pressed && { opacity: .75 }]}>
    {busy && <ActivityIndicator color={secondary ? colors.teal : 'white'} />}
    <Text style={[s.buttonText, secondary && { color: colors.teal }]}>{title}</Text>
  </Pressable>;
}
export function Card({ children }: React.PropsWithChildren) { return <View style={s.card}>{children}</View>; }
export function Heading({ children }: React.PropsWithChildren) { return <Text accessibilityRole="header" style={s.heading}>{children}</Text>; }
export function Body({ children }: React.PropsWithChildren) { return <Text style={s.body}>{children}</Text>; }
export function Notice({ text }: { text: string }) { return text ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.notice}>{text}</Text> : null; }
export const s = StyleSheet.create({
  page: { padding: 24, gap: 20, paddingBottom: 36 },
  title: { color: colors.ink, fontSize: 34, fontWeight: '700', letterSpacing: -1 },
  eyebrow: { color: colors.teal, fontSize: 12, fontWeight: '800', letterSpacing: 2 },
  heading: { color: colors.ink, fontSize: 21, fontWeight: '700' },
  body: { color: colors.muted, fontSize: 17, lineHeight: 26 },
  card: { backgroundColor: 'white', borderWidth: 1, borderColor: colors.line, padding: 20, borderRadius: 24, gap: 14 },
  button: { minHeight: 56, borderRadius: 16, backgroundColor: colors.teal, padding: 16, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10 },
  secondary: { backgroundColor: colors.pale, borderWidth: 1, borderColor: '#B4D3C8' },
  buttonText: { color: 'white', fontSize: 17, fontWeight: '700', textAlign: 'center' },
  notice: { color: colors.danger, backgroundColor: '#FFF0E9', padding: 16, borderRadius: 14, fontSize: 16, lineHeight: 24 },
  input: { borderWidth: 1, borderColor: '#8A9F95', borderRadius: 14, padding: 16, fontSize: 17, color: colors.ink, backgroundColor: 'white', minHeight: 56 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  chip: { paddingHorizontal: 16, paddingVertical: 14, borderRadius: 24, borderWidth: 1, borderColor: colors.line, backgroundColor: 'white' },
  chipSelected: { backgroundColor: colors.pale, borderColor: colors.teal },
});
