import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Modal, ScrollView, StyleSheet, Text, View, Pressable, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { useAudioPlayer } from 'expo-audio';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Button, colors, Notice } from '../components/ui';
import { VoiceQuestion } from '../components/VoiceQuestion';
import { advanceWarning } from '../services/warnings';
import { normalizeServer } from '../services/api';
import type { Settings } from '../types';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

type Props = { settings: Settings; stop: () => void };

export default function Live({ settings, stop, launch }: Props & { launch: { pending: boolean } }) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const permissionPrompt = useRef(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const cameraPermission = useRef({ permission, requestPermission });
  cameraPermission.current = { permission, requestPermission };
  const cancelStartup = useRef<() => void>(() => { launch.pending = false; });
  useEffect(() => {
    if (!launch.pending || !settings.server) return;
    let active = true;
    let remaining = 3;
    let awaitingForeground = false;
    const start = () => {
      if (!active) return;
      awaitingForeground = false;
      stop(); setMessage(''); setRunning(true);
    };
    setCountdown(remaining);
    const interval = setInterval(() => { remaining -= 1; if (active) setCountdown(Math.max(0, remaining)); }, 1000);
    const timer = setTimeout(() => {
      clearInterval(interval);
      launch.pending = false;
      setCountdown(null);
      if (AppState.currentState !== 'active') return;
      void (async () => {
        try {
          const current = cameraPermission.current;
          const access = current.permission?.granted ? current.permission : await current.requestPermission();
          if (!active) return;
          if (!access.granted) { setMessage('Allow camera access to start Live.'); return; }
          if (AppState.currentState !== 'active') { awaitingForeground = true; return; }
          start();
        } catch { if (active) setMessage('Could not start the camera. Check permissions and try again.'); }
      })();
    }, 3000);
    const cancel = () => {
      active = false; launch.pending = false;
      clearTimeout(timer); clearInterval(interval); setCountdown(null);
    };
    cancelStartup.current = cancel;
    const subscription = AppState.addEventListener('change', state => {
      // Once the timer has fired, allow the native permission prompt to finish.
      if (state === 'background' || (state !== 'active' && launch.pending)) cancel();
      else if (state === 'active' && awaitingForeground) start();
    });
    return () => { active = false; launch.pending = false; clearTimeout(timer); clearInterval(interval); subscription.remove(); };
  }, [launch, settings.server, stop]);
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

  if (running) return <LiveSession permissionPrompt={permissionPrompt} settings={settings} finish={finish}
    onEnd={() => { stop(); finish('Live camera stopped.'); }} />;
  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={[styles.welcome, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 110 }]}>
      <View style={styles.welcomeMark}><Ionicons name="aperture-outline" size={50} color="#9DEAE1" /></View>
      <Text style={styles.eyebrow}>AI VISION · LIVE</Text>
      <Text accessibilityRole="header" style={styles.introTitle}>Your world,
out loud.</Text>
      <Text style={styles.introText}>Point your camera and ask a question. The voice circle lights up when your phone hears you.</Text>
      {!settings.server && <Text style={styles.introText}>Add your server address in Settings first.</Text>}
      {countdown !== null && <View style={{ gap: 12 }}>
        <Text accessibilityLiveRegion="polite" style={styles.introText}>Starting Live in {countdown} seconds…</Text>
        <Button title="Cancel automatic start" secondary onPress={() => cancelStartup.current()} />
      </View>}
      {permission?.granted
        ? <Button title="Start live camera" disabled={!settings.server} onPress={() => { cancelStartup.current(); stop(); setMessage(''); setRunning(true); }} />
        : <Button title={permission?.canAskAgain === false ? 'Open camera settings' : 'Allow camera access'} disabled={!permission}
            onPress={() => { cancelStartup.current(); void (permission?.canAskAgain === false ? Linking.openSettings() : requestPermission())
              .catch(() => setMessage('Could not open camera permissions. Check iPhone Settings.')); }} />}
      <Text style={styles.small}>Camera and microphone start together. English and Arabic are detected automatically.</Text>
      <Notice text={message} />
    </ScrollView>
  </View>;

}

function LiveSession({ settings, finish, permissionPrompt, onEnd }: Omit<Props, 'stop'> & { onEnd: () => void; finish: (reason: string) => void; permissionPrompt: React.RefObject<boolean> }) {
  const camera = useRef<CameraView>(null);
  const alertPlayer = useAudioPlayer(require('../../assets/obstacle-alert.wav'));
  const alertPlayerRef = useRef(alertPlayer);
  alertPlayerRef.current = alertPlayer;
  const voiceBusy = useRef(false);
  const lastBeep = useRef(0);
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState('');
  const latest = useRef<ArrayBuffer | null>(null);
  const [sharing, setSharing] = useState(false);
  const [storage, setStorage] = useState('Waiting to save a frame');
  const [warningStatus, setWarningStatus] = useState('Checking for visible obstacles');
  const [warning, setWarning] = useState<{ text: string; at: number; announce?: boolean } | null>(null);
  const connection = useRef<WebSocket | null>(null);
  const detectedLanguage = useRef<'en' | 'ar'>('en');
  const onLanguage = useCallback((language: 'en' | 'ar') => { detectedLanguage.current = language; }, []);
  const lastWarning = useRef({ text: '', at: 0 });
  const onBusy = useCallback((active: boolean) => {
    voiceBusy.current = active;
    if (connection.current?.readyState === WebSocket.OPEN) connection.current.send(JSON.stringify({ type: 'question', active }));
  }, []);
  useEffect(() => {
    if (!warning) return;
    const timer = setTimeout(() => setWarning(null), Math.max(0, 10000 - (Date.now() - warning.at)));
    return () => clearTimeout(timer);
  }, [warning]);
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const landscape = width > height;
  useEffect(() => {
    if (!ready) {
      const waiting = setTimeout(() => finish('Camera did not start. Please try again.'), 15000);
      return () => clearTimeout(waiting);
    }
    const address = normalizeServer(settings.server).replace(/^http/, 'ws') + '/live/publish?detect=false&alerts=true';
    const socket = new WebSocket(address);
    connection.current = socket;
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
        if (reply.privacy_status === 'unavailable') {
          setStorage('Face blurring unavailable. Frames are paused.');
          latest.current = null;
        }
        if (reply.storage_status === 'saved') setStorage('Saving blurred frames every 5 seconds');
        if (reply.storage_status === 'unavailable') setStorage('Frame saving unavailable. Check the database.');
        if (reply.warning_status) {
          setWarningStatus(reply.warning_status === 'checked'
            ? reply.warning_provider === 'pretrained-doors'
              ? 'Closed-door checks active; obstacle checks off'
              : reply.warning_provider === 'pretrained-depth-experimental'
              ? 'Experimental closed-door and obstacle checks'
              : reply.warning_provider === 'yolo-depth-experimental'
              ? 'Experimental object and depth checks; door and sign detection unavailable'
              : 'Checking periodically for visible obstacles'
            : reply.warning_status === 'loading' ? 'Loading warning checks…'
              : reply.warning_status === 'busy' ? 'Warning checks are busy'
              : reply.warning_status === 'disabled' ? 'Warning checks are disabled on this backend'
              : 'Warning checks unavailable. Check the backend terminal.');
          const labels: Record<string, string> = detectedLanguage.current === 'ar'
            ? { closed_door: 'قد يكون هناك باب مغلق أمامك.', obstacle: 'قد يكون هناك عائق أمامك.', warning_sign: 'تظهر علامة تحذير في المشهد.' }
            : { closed_door: 'Possible closed door ahead.', obstacle: 'Possible obstacle ahead.', warning_sign: 'A warning sign is visible.' };
          const text = ((reply.warnings ?? []) as string[]).map(key => labels[key]).filter(Boolean).join(' ');
          if (text && voiceBusy.current && (reply.warning_age || 0) < 10 && Date.now() - lastBeep.current > 8000) {
            lastBeep.current = Date.now();
            // A separate player: never change audio mode, stop speech, or touch recording.
            const player = alertPlayerRef.current;
            player.volume = 0.35;
            void player.seekTo(0).then(() => { if (active) player.play(); }).catch(() => {
              // Keep visual warnings and the active question working if playback fails.
            });
          }
          if (reply.warning_status === 'checked') {
            const update = advanceWarning(text, (reply.warning_age || 0) * 1000, Date.now(), lastWarning.current);
            if (update) {
              lastWarning.current = update.lastAnnounced;
              setWarning(update.warning);
            }
          }
        }
        watchConnection();
        next = setTimeout(() => void sendFrame(), reply.type === 'ready' ? 0 : 500);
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
      alertPlayerRef.current.pause();
      connection.current = null;
      latest.current = null;
    };
  }, [ready, settings.server, finish]);

  return <View style={styles.screen}>
    <CameraView ref={camera} facing="back" pictureSize="640x480" animateShutter={false} mute
      style={StyleSheet.absoluteFill} onCameraReady={() => setReady(true)}
      onMountError={() => finish('Camera unavailable. Check camera permissions and try again.')} />
    <View pointerEvents="box-none" style={[styles.topOverlay, { top: insets.top + 12, left: Math.max(16, insets.left), right: Math.max(16, insets.right) }]}>
      <View style={styles.topRow}>
        <View style={styles.liveBadge}><View style={[styles.liveDot, !code && { backgroundColor: '#F6D99B' }]} /><Text style={styles.liveText}>{code ? 'LIVE VISION' : 'CONNECTING'}</Text></View>
        <View style={styles.topActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Session details and dashboard pairing" onPress={() => setSharing(true)} style={styles.iconButton}><Ionicons name="information-circle-outline" size={25} color="white" /></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="End live session" onPress={onEnd} style={styles.endButton}><Ionicons name="close" size={22} color="white" /><Text style={styles.endText}>End</Text></Pressable>
        </View>
      </View>
      {!warning && !!code && <Text style={[styles.small, { backgroundColor: 'rgba(7, 19, 31, 0.85)', padding: 10, borderRadius: 12 }]}>{warningStatus}</Text>}
      {!!warning && <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.warning, landscape && { maxWidth: '48%' }]}>
        <Ionicons name="warning" size={26} color="#FFDA8B" /><Text style={styles.warningText}>{warning.text}</Text>
      </View>}
    </View>
    <View pointerEvents="box-none" style={[styles.voiceDock, { bottom: insets.bottom + 86 }, landscape && { right: Math.max(16, insets.right), left: undefined, width: '46%', maxWidth: 380 }]}>
      {!!code ? <VoiceQuestion overlay onLanguage={onLanguage} settings={settings} latest={latest} permissionPrompt={permissionPrompt} code={code} onBusy={onBusy} warning={warning} />
        : <View style={styles.connecting}><Text style={styles.liveText}>Connecting your assistant…</Text><Text style={styles.small}>The microphone starts when the camera connects.</Text></View>}
    </View>
    <Modal visible={sharing} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSharing(false)}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.detailsHeader}><Text accessibilityRole="header" style={styles.detailsTitle}>Live session</Text><Pressable accessibilityRole="button" accessibilityLabel="Close session details" onPress={() => setSharing(false)} style={styles.iconButton}><Ionicons name="close" size={26} color="white" /></Pressable></View>
        <ScrollView contentContainerStyle={styles.details}>
          <Text style={styles.eyebrow}>PAIR YOUR DASHBOARD</Text>
          <Text selectable style={styles.pairCode}>{code || 'Connecting…'}</Text>
          <Text style={styles.introText}>Enter this code in the web dashboard to view this session.</Text>
          <Text style={styles.eyebrow}>SAVED FRAMES</Text><Text style={styles.introText}>{storage}</Text>
          <Text style={styles.eyebrow}>WARNINGS</Text><Text style={styles.introText}>{warningStatus}. Camera alerts can miss hazards. Use your usual mobility aid.</Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  welcome: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 28, gap: 22 },
  welcomeMark: { width: 88, height: 88, borderRadius: 28, backgroundColor: '#15383D', alignItems: 'center', justifyContent: 'center' },
  eyebrow: { color: '#9DEAE1', fontSize: 12, letterSpacing: 2, fontWeight: '700' },
  introTitle: { color: 'white', fontSize: 42, lineHeight: 48, fontWeight: '700', letterSpacing: -1.5 },
  introText: { color: '#D2DEE8', fontSize: 17, lineHeight: 26 },
  small: { color: '#B7C6D3', fontSize: 13, lineHeight: 20 },
  topOverlay: { position: 'absolute', gap: 16 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  topActions: { flexDirection: 'row', gap: 8 },
  liveBadge: { flexDirection: 'row', gap: 8, alignItems: 'center', borderRadius: 24, paddingHorizontal: 14, minHeight: 44, backgroundColor: 'rgba(7, 19, 31, 0.85)' },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#80F1CB' },
  liveText: { color: 'white', fontSize: 12, fontWeight: '700', letterSpacing: 1.4 },
  iconButton: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: 'rgba(7, 19, 31, 0.85)' },
  endButton: { minHeight: 48, paddingHorizontal: 16, borderRadius: 24, backgroundColor: '#7B3238', flexDirection: 'row', alignItems: 'center', gap: 4 },
  endText: { color: 'white', fontSize: 15, fontWeight: '700' },
  voiceDock: { position: 'absolute', left: 18, right: 18, alignItems: 'center' },
  warning: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 20, backgroundColor: '#493113', borderWidth: 1, borderColor: '#B6893E' },
  warningText: { color: '#FFE6B3', flex: 1, fontSize: 19, lineHeight: 26, fontWeight: '700' },
  connecting: { padding: 22, gap: 10, borderRadius: 24, backgroundColor: 'rgba(7, 19, 31, 0.88)' },
  detailsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20 },
  detailsTitle: { color: 'white', fontSize: 24, fontWeight: '700' },
  details: { padding: 24, gap: 18 },
  pairCode: { color: 'white', fontSize: 25, lineHeight: 34, letterSpacing: 2 },
});
