import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
export const colors = { ink: '#F1F6FA', muted: '#B2BFCD', teal: '#9DEAE1', pale: '#17343D', bg: '#07131F', surface: '#112230', line: '#304654', danger: '#FFC1B5' };
export function Button({ title, onPress, secondary = false, disabled = false, busy = false }: { title: string; onPress: () => void; secondary?: boolean; disabled?: boolean; busy?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={onPress} style={({ pressed }) => [s.button, secondary && s.secondary, (disabled || busy) && { opacity: .55 }, pressed && { opacity: .75 }]}>
    {busy && <ActivityIndicator color={secondary ? colors.teal : colors.bg} />}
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
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, padding: 20, borderRadius: 24, gap: 14 },
  button: { minHeight: 56, borderRadius: 16, backgroundColor: colors.teal, padding: 16, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10 },
  secondary: { backgroundColor: colors.pale, borderWidth: 1, borderColor: colors.line },
  buttonText: { color: colors.bg, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  notice: { color: colors.danger, backgroundColor: '#3C252A', padding: 16, borderRadius: 14, fontSize: 16, lineHeight: 24 },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 14, padding: 16, fontSize: 17, color: colors.ink, backgroundColor: colors.surface, minHeight: 56 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  chip: { paddingHorizontal: 16, paddingVertical: 14, borderRadius: 24, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  chipSelected: { backgroundColor: colors.pale, borderColor: colors.teal },
});
