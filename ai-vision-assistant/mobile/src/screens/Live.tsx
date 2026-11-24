import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, ScrollView, StyleSheet, Text, View, Pressable, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Body, Button, Card, Notice, s } from '../components/ui';
import { VoiceQuestion } from '../components/VoiceQuestion';
import { normalizeServer } from '../services/api';
import type { Settings } from '../types';

type Props = { settings: Settings; stop: () => void };

export default function Live({ settings, stop }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const permissionPrompt = useRef(false);
  const finish = useCallback((reason: string) => {
    setRunning(false);
    setMessage(reason);
  }, []);

  useEffect(() => {
    if (!running) return;
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background' || (state !== 'active' && !permissionPrompt.current)) finish('Live camera stopped.');
    });
    return () => listener.remove();
  }, [finish, running]);

  return <View style={{ flex: 1 }}><ScrollView contentContainerStyle={styles.page}>
    <Text accessibilityRole="header" style={s.title}>Live camera</Text>
    {running ? <LiveSession permissionPrompt={permissionPrompt} settings={settings} finish={finish} /> : <Card>
      <View style={styles.intro}><Ionicons name="videocam-outline" color="#BBF4DF" size={46} accessible={false} />
        <Text style={styles.introTitle}>Ask about your surroundings</Text>
        <Text style={styles.introText}>Start the camera and microphone, then ask aloud. You’ll hear an answer when you pause.</Text></View>
      {!settings.server && <Body>Add your server address in Settings first.</Body>}
      {permission?.granted
        ? <Button title="Start camera and microphone" disabled={!settings.server} onPress={() => { stop(); setMessage(''); setRunning(true); }} />
        : <Button title={permission?.canAskAgain === false ? 'Open camera settings' : 'Allow camera access'} disabled={!permission}
            onPress={() => { void (permission?.canAskAgain === false ? Linking.openSettings() : requestPermission())
              .catch(() => setMessage('Could not open camera permissions. Check iPhone Settings.')); }} />}
      <Notice text={message} />
    </Card>}
    </ScrollView>
    {running && <View style={styles.footer}><Button title="End live session" onPress={() => { stop(); finish('Live camera stopped.'); }} /></View>}
  </View>;
}

function LiveSession({ settings, finish, permissionPrompt }: Omit<Props, 'stop'> & { finish: (reason: string) => void; permissionPrompt: React.RefObject<boolean> }) {
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState('');
  const latest = useRef<ArrayBuffer | null>(null);
  const [sharing, setSharing] = useState(false);
  const { height } = useWindowDimensions();
  useEffect(() => {
    if (!ready) {
      const waiting = setTimeout(() => finish('Camera did not start. Please try again.'), 15000);
      return () => clearTimeout(waiting);
    }
    const address = normalizeServer(settings.server).replace(/^http/, 'ws') + '/live/publish?detect=false';
    const socket = new WebSocket(address);
    let active = true;
    let next: ReturnType<typeof setTimeout>;
    let deadline: ReturnType<typeof setTimeout>;

    function fail(reason: string) {
      if (!active) return;
      active = false;
      clearTimeout(next);
      clearTimeout(deadline);
      socket.close();
      finish(reason);
    }
    function watchConnection() {
      clearTimeout(deadline);
      deadline = setTimeout(() => fail('Camera connection timed out. Check Wi-Fi and start again.'), 15000);
    }
    async function sendFrame() {
      if (!active || !camera.current) return;
      try {
        const photo = await camera.current.takePictureAsync({ quality: 0.55, shutterSound: false });
        const file = new File(photo.uri);
        let resized: File | undefined;
        try {
          if (!active) return;
          // Still-photo dimensions can exceed the requested preview preset.
          if (Math.max(photo.width, photo.height) > 960) {
            const size = photo.width >= photo.height ? { width: 640 } : { height: 640 };
            const small = await manipulateAsync(photo.uri, [{ resize: size }], { format: SaveFormat.JPEG, compress: 0.55 });
            resized = new File(small.uri);
          }
          if (!active) return;
          const bytes = await (resized ?? file).arrayBuffer();
          if (active && socket.readyState === WebSocket.OPEN) {
            latest.current = bytes;
            socket.send(bytes);
          }
        } finally {
          if (resized?.exists) resized.delete();
          if (file.exists) file.delete();
        }
      } catch {
        fail('Could not send a camera frame. Please start again.');
      }
    }
    watchConnection();
    socket.onmessage = event => {
      if (!active) return;
      try {
        const reply = JSON.parse(event.data);
        if (reply.type === 'ready') setCode(reply.code);
        else if (reply.type !== 'ack') throw new Error('Unexpected camera response');
        watchConnection();
        next = setTimeout(() => void sendFrame(), reply.type === 'ready' ? 0 : 100);
      } catch {
        fail('The server sent an unexpected response. Check your backend version.');
      }
    };
    socket.onerror = () => fail('Could not reach the live server. Check your server address and Wi-Fi.');
    socket.onclose = () => fail('Live connection closed. Start the camera to reconnect.');
    return () => {
      active = false;
      clearTimeout(next);
      clearTimeout(deadline);
      socket.close();
    };
  }, [ready, settings.server, finish]);

  return <>
    <View style={styles.preview}>
      <CameraView ref={camera} facing="back" pictureSize="640x480" animateShutter={false} mute
        style={{ height: Math.min(360, height * 0.39), width: '100%' }} onCameraReady={() => setReady(true)}
        onMountError={() => finish('Camera unavailable. Check camera permissions and try again.')} />
      <View style={styles.cameraBar}>
        <Text style={styles.cameraState}>{code ? 'Live camera on' : 'Connecting…'}</Text>
        {!!code && <Pressable accessibilityRole="button" accessibilityState={{ expanded: sharing }} onPress={() => setSharing(v => !v)} style={styles.share}>
          <Ionicons name="desktop-outline" color="white" size={18} /><Text style={styles.shareText}>Pair dashboard</Text>
        </Pressable>}
      </View>
      {sharing && <Text selectable accessibilityLabel={'Pairing code ' + code.split('').join(' ')} style={styles.pairCode}>{code}</Text>}
    </View>
    {!!code && <VoiceQuestion settings={settings} latest={latest} permissionPrompt={permissionPrompt} />}
  </>;
}

const styles = StyleSheet.create({
  page: { padding: 18, gap: 14, paddingBottom: 24 },
  footer: { paddingHorizontal: 18, paddingVertical: 10 },
  intro: { backgroundColor: '#123C39', borderRadius: 18, padding: 22, gap: 14 },
  introTitle: { color: 'white', fontSize: 25, fontWeight: '700' },
  introText: { color: '#E1F3EC', fontSize: 17, lineHeight: 25 },
  preview: { overflow: 'hidden', borderRadius: 20, backgroundColor: '#113733' },
  cameraBar: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14 },
  cameraState: { color: '#B8F3D9', fontSize: 16, fontWeight: '700', paddingVertical: 12 },
  share: { minHeight: 48, flexDirection: 'row', gap: 8, alignItems: 'center' },
  shareText: { color: 'white', fontSize: 15 },
  pairCode: { paddingHorizontal: 14, paddingBottom: 12, color: 'white', fontSize: 20, letterSpacing: 2 },
});
