import React, { useEffect, useRef, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import type { Frame, SearchMode } from '../types';
import { getFrames, normalizeServer, request, sessionHeader } from '../services/api';
import { memorySession } from '../services/session';
import { Body, Button, Card, colors, Heading, Notice, s } from '../components/ui';
const modes: [SearchMode, string][] = [['recent', 'Recent'], ['meaning', 'Meaning'], ['object', 'Object'], ['text', 'Text'], ['time', 'Time']];
export default function History({ server, speak, stop }: { server: string; speak: (text: string) => void; stop: () => void }) {
  const [mode, setMode] = useState<SearchMode>('recent'); const [query, setQuery] = useState('');
  const [start, setStart] = useState(''); const [end, setEnd] = useState('');
  const [frames, setFrames] = useState<Frame[]>([]); const [selected, setSelected] = useState<Frame | null>(null);
  const [token, setToken] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  async function load() {
    const id = ++sequence.current; setBusy(true); setError(''); setFrames([]);
    try {
      const session = await memorySession(server);
      const rows = await getFrames(server, session, mode, query, start, end);
      if (sequence.current === id) { setToken(session); setFrames(rows); }
    }
    catch (e) { if (sequence.current === id) setError(e instanceof Error ? e.message : 'Could not load history.'); }
    finally { if (sequence.current === id) setBusy(false); }
  }
  useEffect(() => { if (server) void load(); return () => { sequence.current++; }; }, [server]);
  function confirmDelete(frame: Frame) {
    Alert.alert('Delete saved moment?', 'This also removes answers linked to this saved image.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        setBusy(true);
        setError('');
        stop();
        void request(server, '/memory/frames/' + frame.id, { method: 'DELETE', headers: sessionHeader(token) })
          .then(() => {
            setSelected(null);
            setFrames(items => items.filter(item => item.id !== frame.id));
          })
          .catch(cause => setError(cause instanceof Error ? cause.message : 'Could not delete the saved moment.'))
          .finally(() => setBusy(false));
      }},
    ]);
  }
  if (selected) return <ScrollView contentContainerStyle={s.page}>
    <Button title="Back to history" secondary onPress={() => { stop(); setSelected(null); }} />
    <Text accessibilityRole="header" style={s.title}>Saved moment</Text>
    <Body>{new Date(selected.observed_at).toLocaleString()}</Body>
    <Image accessibilityLabel="Stored image" resizeMode="contain" style={{ height: 220 }}
      source={{ uri: normalizeServer(server) + '/memory/frames/' + selected.id + '/image', headers: sessionHeader(token) }} />
    <Card><Heading>Description</Heading><Body>{selected.scene_description || 'This search response does not include a description.'}</Body></Card>
    <Card><Heading>Objects</Heading><Body>{selected.objects_detected?.map(o => o.label).join(', ') || 'No object information in this result.'}</Body></Card>
    <Card><Heading>Recognized text</Heading><Body>{selected.ocr?.map(line => line.text).join('\n') || 'No recognized text in this result.'}</Body></Card>
    <Button title="Read saved result" onPress={() => speak([selected.scene_description, selected.objects_detected?.map(o => o.label).join(', '), selected.ocr?.map(line => line.text).join('\n')].filter(Boolean).join('. ') || 'No description is available.')} />
    <Button title="Stop reading" secondary onPress={stop} />
    <Button title="Delete saved moment" secondary busy={busy} onPress={() => confirmDelete(selected)} />
    <Notice text={error} />
  </ScrollView>;
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
    <Text style={s.eyebrow}>REVISIT YOUR DAY</Text><Text accessibilityRole="header" style={s.title}>Your moments.</Text>
    <Body>Find something you saw, read, or recognized.</Body>
    <View style={s.row}>{modes.map(([value, label]) => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: mode === value }} onPress={() => { sequence.current++; setBusy(false); setFrames([]); setError(''); setMode(value); }} style={[s.chip, mode === value && s.chipSelected]}><Text style={{ color: colors.ink, fontWeight: '600', fontSize: 16 }}>{label}</Text></Pressable>)}</View>
    {mode !== 'recent' && mode !== 'time' && <TextInput accessibilityLabel="Search query" placeholder={mode === 'meaning' ? 'Something to sit on…' : mode === 'object' ? 'Object label, e.g. chair' : 'Words you saw…'} placeholderTextColor={colors.muted} value={query} onChangeText={setQuery} style={s.input} returnKeyType="search" onSubmitEditing={() => { if (!busy) void load(); }} />}
    {mode === 'time' && <><Body>Enter local dates and times, for example 2026-11-16T09:00.</Body><TextInput accessibilityLabel="Start date and time" placeholder="Start: YYYY-MM-DDTHH:mm" value={start} onChangeText={setStart} style={s.input} autoCapitalize="none" /><TextInput accessibilityLabel="End date and time" placeholder="End: YYYY-MM-DDTHH:mm" value={end} onChangeText={setEnd} style={s.input} autoCapitalize="none" /></>}
    <Button title={busy ? 'Searching…' : mode === 'recent' ? 'Load recent moments' : 'Search moments'} busy={busy} onPress={() => void load()} />
    <Notice text={error || (!server ? 'Add your server address in Settings to load history.' : '')} />
    {!busy && !error && frames.length === 0 && <Card><Heading>No moments to show</Heading><Body>Run a search or save your first scan.</Body></Card>}
    {frames.map(frame => <Card key={frame.id}>
      <Heading>{frame.scene_description?.slice(0, 100) || 'Saved frame'}</Heading>
      {frame.observed_at && <Body>{new Date(frame.observed_at).toLocaleString()}</Body>}
      <Body>{frame.objects_detected?.map(o => o.label).join(' · ') || frame.ocr?.map(line => line.text).join(' · ') || 'Saved scan'}</Body>
      <Button title={`Open moment ${frame.id}`} secondary onPress={() => setSelected(frame)} />
    </Card>)}
  </ScrollView>;
}
