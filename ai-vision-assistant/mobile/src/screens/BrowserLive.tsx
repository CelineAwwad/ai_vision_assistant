import React, { useState } from 'react';
import { Linking, ScrollView, Text } from 'react-native';
import { Body, Button, Card, Heading, Notice, s } from '../components/ui';
import { nativeLiveURL } from '../services/api';
import { memorySession } from '../services/session';

export default function BrowserLive({ server, openSettings }: { server: string; openSettings: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function open() {
    setBusy(true);
    setError('');
    try {
      const url = nativeLiveURL(server);
      const token = await memorySession(server);
      url.hash = 'session=' + token;
      await Linking.openURL(url.toString());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open the camera page.');
    } finally {
      setBusy(false);
    }
  }

  return <ScrollView contentContainerStyle={s.page}>
    <Text accessibilityRole="header" style={s.title}>Live camera</Text>
    <Card>
      <Heading>Stream in your browser</Heading>
      <Body>Open the camera page to share live video with the dashboard and ask spoken questions.</Body>
      <Body>Save the computer’s HTTPS address ending in /api in Settings first.</Body>
      <Button title="Open Live Camera" busy={busy} onPress={() => void open()} />
      <Button title="Connection settings" secondary onPress={openSettings} />
      <Notice text={error} />
    </Card>
  </ScrollView>;
}
