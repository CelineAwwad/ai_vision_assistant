import React, { useState } from 'react';
import { ScrollView, Switch, Text, TextInput, View } from 'react-native';
import type { Settings } from '../types';
import { normalizeServer, request } from '../services/api';
import { Body, Button, Card, colors, Heading, Notice, s } from '../components/ui';
export default function SettingsScreen({ settings, save, speak }: { settings: Settings; save: (value: Settings) => Promise<void>; speak: (text: string) => void }) {
  const [draft, setDraft] = useState(settings); const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true); setMessage(''); setError('');
    try {
      const server = normalizeServer(draft.server);
      const health = await request<{ status: string; service: string }>(server, '/health');
      if (health.status !== 'ok' || health.service !== 'ai-vision-backend') throw new Error('This address does not appear to be the AI Vision backend.');
      await save({ ...draft, server }); setDraft({ ...draft, server }); setMessage('Connected. Your settings are saved.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not connect.'); }
    finally { setBusy(false); }
  }
  async function savePreferences() {
    setError(''); setMessage('');
    try { const next = { ...draft, server: draft.server.trim() ? normalizeServer(draft.server) : '' }; await save(next); setDraft(next); setMessage('Settings saved.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
  }
  return <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
    <Text style={s.eyebrow}>MAKE IT YOURS</Text><Text accessibilityRole="header" style={s.title}>Settings.</Text>
    <Card><Heading>Your connection</Heading><Body>Use your computer’s Wi-Fi address. Keep the computer and iPhone on the same network.</Body>
      <TextInput accessibilityLabel="Backend server address" value={draft.server} onChangeText={server => setDraft({ ...draft, server })} placeholder="http://192.168.1.20:8000" placeholderTextColor={colors.muted} autoCorrect={false} autoCapitalize="none" keyboardType="url" style={s.input} />
      <Button title="Test connection and save" onPress={() => void connect()} busy={busy} />
    </Card>
    <Card><Heading>Spoken results</Heading>
      <View style={[s.row, { justifyContent: 'space-between' }]}><Text style={[s.body, { flex: 1 }]}>Read results automatically</Text><Switch accessibilityLabel="Read results automatically" value={draft.autoSpeak} onValueChange={autoSpeak => setDraft({ ...draft, autoSpeak })} trackColor={{ true: colors.teal }} /></View>
      <Body>Reading speed: {draft.rate.toFixed(1)}</Body>
      <View style={s.row}><Button title="Slower" secondary disabled={draft.rate <= 0.5} onPress={() => setDraft({ ...draft, rate: Math.max(0.5, draft.rate - 0.1) })} /><Button title="Faster" secondary disabled={draft.rate >= 1.3} onPress={() => setDraft({ ...draft, rate: Math.min(1.3, draft.rate + 0.1) })} /></View>
      <Body>Language for spoken questions and answers</Body>
      <Button title={draft.language === 'en-US' ? 'English selected — switch to Arabic' : 'Arabic selected — switch to English'} secondary onPress={() => setDraft({ ...draft, language: draft.language === 'en-US' ? 'ar' : 'en-US' })} />
      <Button title="Save preferences" onPress={() => void savePreferences()} />
      <Button title="Test saved voice" secondary onPress={() => speak(settings.language === 'ar' ? 'مرحباً، مساعد الرؤية جاهز.' : 'Hello. Your vision assistant is ready.')} />
      <Body>If speech is silent on iPhone, turn off Silent Mode and raise the volume. VoiceOver can read every control; turn off automatic reading if the voices overlap.</Body>
    </Card>
    <Notice text={error} />{message ? <Body>{message}</Body> : null}
    <Card><Heading>About your scans</Heading><Body>Photos are sent to your configured server for analysis. The server saves recognized text, objects, and descriptions. Saved image previews are not available in this version.</Body></Card>
  </ScrollView>;
}
