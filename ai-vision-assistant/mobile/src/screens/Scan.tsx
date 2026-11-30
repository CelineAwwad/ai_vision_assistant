import React, { useRef, useState } from 'react';
import { AccessibilityInfo, Image, Linking, ScrollView, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import type { Analysis, Settings } from '../types';
import { qualityMessage, request, spokenResult, upload } from '../services/api';
import { memorySession } from '../services/session';
import { Body, Button, Card, colors, Heading, Notice, s } from '../components/ui';

export default function Scan({ settings, speak, stop, openSettings }: { settings: Settings; speak: (text: string) => void; stop: () => void; openSettings: () => void }) {
  const [result, setResult] = useState<Analysis | null>(null);
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const locked = useRef(false);

  async function capture(camera: boolean) {
    if (locked.current) return;
    if (!settings.server) { setError('Add your server address in Settings before scanning.'); return; }
    locked.current = true; setBusy(true); setError(''); stop();
    try {
      if (camera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) { setPermissionDenied(true); throw new Error('Camera access is off. Enable it in system settings or choose a photo instead.'); }
      }
      setPermissionDenied(false);
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85, allowsEditing: false };
      const selection = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (selection.canceled) return;
      setResult(null);
      const asset = selection.assets[0];
      // iPhone library assets may be HEIC. The API accepts JPEG/PNG only.
      const resized = await manipulateAsync(asset.uri, asset.width > 1600 ? [{ resize: { width: 1600 } }] : [], { compress: 0.85, format: SaveFormat.JPEG });
      setPhoto(resized.uri);
      AccessibilityInfo.announceForAccessibility('Photo captured. Uploading and analyzing.');
      const memory = await request<{ enabled: boolean }>(settings.server, '/memory/status');
      const session = memory.enabled ? await memorySession(settings.server) : undefined;
      const analysis = await upload(settings.server, new File(resized.uri), session);
      setResult(analysis);
      if (settings.autoSpeak) speak(spokenResult(analysis));
      else AccessibilityInfo.announceForAccessibility('Analysis complete. Results are below.');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not analyze this photo.';
      setError(message); AccessibilityInfo.announceForAccessibility(message);
    } finally { locked.current = false; setBusy(false); }
  }

  return <ScrollView contentContainerStyle={s.page}>
    <Text style={s.eyebrow}>YOUR EVERYDAY VISION COMPANION</Text>
    <Text accessibilityRole="header" style={s.title}>A little more clarity.</Text>
    <Body>Capture a moment. Hear what’s around you.</Body>
    <Card>
      <View style={{ height: 150, borderRadius: 20, backgroundColor: colors.pale, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="scan-outline" size={76} color={colors.teal} accessible={false} />
      </View>
      <Heading>What’s in front of you?</Heading>
      <Body>Only scan where you have permission. Scans may be saved in History with detected faces blurred.</Body>
      <Button title={busy ? 'Preparing or analyzing photo…' : 'Take a photo'} busy={busy} onPress={() => void capture(true)} />
      <Button title="Choose from photos" secondary disabled={busy} onPress={() => void capture(false)} />
      {!settings.server && <Button title="Set up connection" secondary onPress={openSettings} />}
      {busy && <Body>The first scan may take longer while the server loads its models.</Body>}
    </Card>
    <Notice text={error} />
    {permissionDenied && <Button title="Open system settings" secondary onPress={() => { void Linking.openSettings(); }} />}
    {result && <>
      <Text accessibilityRole="header" style={s.title}>Your results</Text>
      {photo && <Image source={{ uri: photo }} accessibilityLabel="Photo you just analyzed" style={{ width: '100%', height: 200, borderRadius: 20 }} resizeMode="cover" />}
      {result.status === 'skipped' && <Notice text={qualityMessage(result)} />}
      {result.status === 'error' && <Notice text="Analysis failed. Please try another photo." />}
      {result.status === 'partial' && <Notice text="Some analysis is unavailable. Available results are shown below." />}
      {result.storage_status !== 'saved' && <Notice text="This scan was not saved to History." />}
      <Button title="Read results aloud" onPress={() => speak(spokenResult(result))} />
      <Button title="Stop reading" secondary onPress={stop} />
      {result.scene_description && <Card><Heading>Scene description</Heading><Body>{result.scene_description}</Body></Card>}
      <Card><Heading>Objects</Heading><Body>{result.objects.map(o => o.label).join(', ') || 'No objects recognized.'}</Body></Card>
      <Card><Heading>Recognized text</Heading><Body>{result.text.map(t => t.text).join('\n') || 'No text recognized.'}</Body></Card>
      {result.errors.map((e, i) => <Notice key={i} text={`${e.stage}: ${e.message}`} />)}
    </>}
  </ScrollView>;
}
