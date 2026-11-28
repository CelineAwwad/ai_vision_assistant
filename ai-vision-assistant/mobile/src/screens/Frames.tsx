import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Settings } from '../types';
import { getSavedFrames, savedFrameImage, type FrameCursor, type SavedFrame } from '../services/frames';
import { stopSpeech } from '../services/speech';
import { VoiceQuestion } from '../components/VoiceQuestion';
import { Body, Button, Card, colors, Notice, s } from '../components/ui';

export default function Frames({ settings }: { settings: Settings }) {
  const [frames, setFrames] = useState<SavedFrame[]>([]);
  const [cursor, setCursor] = useState<FrameCursor | null>(null);
  const [selected, setSelected] = useState<SavedFrame | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);

  const load = useCallback(async (next: FrameCursor | null = null) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort(), 15000);
    setLoading(true); setError('');
    try {
      const page = await getSavedFrames(settings.server, next, controller.signal);
      if (controller.signal.aborted) return;
      setFrames(old => {
        if (!next) return page.frames;
        const seen = new Set(old.map(frame => `${frame.kind}:${frame.id}`));
        return [...old, ...page.frames.filter(frame => !seen.has(`${frame.kind}:${frame.id}`))];
      });
      setCursor(page.next_cursor);
    } catch (err) {
      if (pending.current === controller) setError(controller.signal.aborted
        ? 'Loading took too long. Check your connection and try again.'
        : err instanceof Error ? err.message : 'Could not load saved frames.');
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) { setLoading(false); pending.current = null; }
    }
  }, [settings.server]);

  useEffect(() => {
    setFrames([]); setCursor(null); setSelected(null);
    if (settings.server) void load();
    return () => { pending.current?.abort(); pending.current = null; };
  }, [settings.server, load]);

  if (selected) return <SavedMoment key={`${settings.server}:${selected.kind}:${selected.id}`} frame={selected}
    settings={settings} back={() => { stopSpeech(); setSelected(null); }} />;

  return <FlatList data={frames} numColumns={2} keyExtractor={frame => `${frame.kind}:${frame.id}`}
    contentContainerStyle={styles.list} columnWrapperStyle={styles.columns}
    initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5}
    refreshing={loading && frames.length > 0} onRefresh={() => { if (!loading) void load(); }}
    ListHeaderComponent={<View style={styles.header}>
      <Text accessibilityRole="header" style={s.title}>Frames</Text>
      <Body>Choose a saved image, then ask about it by voice.</Body>
      <Button title="Refresh frames" secondary busy={loading} disabled={!settings.server} onPress={() => void load()} />
      <Notice text={error || (!settings.server ? 'Add your server address in Settings to view saved images.' : '')} />
    </View>}
    ListEmptyComponent={loading ? <ActivityIndicator color={colors.teal} accessibilityLabel="Loading saved frames" />
      : !error && settings.server ? <Card><Body>Start a live session or save a scan to see images here.</Body></Card> : undefined}
    renderItem={({ item }) => <Pressable accessibilityRole="button"
      accessibilityLabel={`${item.kind === 'live' ? 'Live frame' : 'Scan'}, ${new Date(item.captured_at).toLocaleString()}. Open to ask a question.`}
      onPress={() => setSelected(item)} style={styles.tile}>
      <Image source={{ uri: savedFrameImage(settings.server, item) }} style={styles.thumbnail} accessible={false} />
      <Text style={styles.label}>{item.kind === 'live' ? 'Live frame' : 'Scan'}</Text>
      <Text style={styles.date}>{new Date(item.captured_at).toLocaleString()}</Text>
    </Pressable>}
    ListFooterComponent={cursor ? <Button title="Load older frames" secondary busy={loading} onPress={() => void load(cursor)} /> : undefined}
  />;
}

function SavedMoment({ frame, settings, back }: { frame: SavedFrame; settings: Settings; back: () => void }) {
  const [asking, setAsking] = useState(false);
  const [imageError, setImageError] = useState(false);
  return <ScrollView contentContainerStyle={s.page}>
    <Button title="Back to frames" secondary onPress={back} />
    <Text accessibilityRole="header" style={s.title}>Saved frame</Text>
    <Body>{new Date(frame.captured_at).toLocaleString()}</Body>
    <Image source={{ uri: savedFrameImage(settings.server, frame) }} style={styles.preview} resizeMode="contain"
      accessibilityLabel={'Saved image from ' + new Date(frame.captured_at).toLocaleString()} onError={() => setImageError(true)} />
    <Notice text={imageError ? 'This image could not be loaded. It may have expired. Refresh the Frames tab or check your connection.' : ''} />
    <Body>Your question will use this saved image.</Body>
    <Button title={asking ? 'Stop voice questions' : 'Ask by voice'} disabled={imageError && !asking}
      onPress={() => { stopSpeech(); setAsking(value => !value); }} />
    {asking && <VoiceQuestion settings={settings} frame={frame} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  list: { padding: 20, gap: 16, paddingBottom: 36 },
  header: { gap: 14, paddingBottom: 8 },
  columns: { gap: 12 },
  tile: { flex: 1, maxWidth: '49%', borderRadius: 18, backgroundColor: 'white', borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  thumbnail: { width: '100%', height: 150, backgroundColor: colors.pale },
  label: { paddingHorizontal: 12, paddingTop: 12, color: colors.ink, fontSize: 18, fontWeight: '700' },
  date: { padding: 12, color: colors.muted, fontSize: 15 },
  preview: { width: '100%', height: 290, borderRadius: 18, backgroundColor: colors.pale },
});
