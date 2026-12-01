import React, { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { speak, stopSpeech } from '../services/speech';
import { normalizeServer } from '../services/api';
import { askSavedFrame, askWhileLive, type SavedFrame } from '../services/frames';
import type { Settings } from '../types';
import { postVoiceForm, usableTranscript, wavUploadForm } from '../services/voice';
import { SpeechWindow } from '../services/listening';
import { Body, Button, colors, Notice } from './ui';
import { VoiceOrb } from './VoiceOrb';
import { microphoneLevel } from '../services/audioLevel';
import { SafeAreaView } from 'react-native-safe-area-context';

type Props = { settings: Settings; overlay?: boolean; onLanguage?: (language: 'en' | 'ar') => void } & (
  { frame: SavedFrame; latest?: never; permissionPrompt?: never; code?: never; onBusy?: never; warning?: never }
  | { frame?: never; latest: React.RefObject<ArrayBuffer | null>; permissionPrompt: React.RefObject<boolean>;
      code: string; onBusy: (busy: boolean) => void; warning: { text: string; at: number; announce?: boolean } | null }
);
type FrameReply = { answer?: string; question_saved?: boolean; scene_status: string; status: string };
const titles = {
  starting: 'Opening microphone', listening: 'Listening for a question', hearing: 'Listening to you',
  transcribing: 'Understanding your question', asking: 'Looking at the scene', speaking: 'Speaking', error: 'Listening paused',
  paused: 'Voice questions paused',
};

export function VoiceQuestion({ settings, latest, permissionPrompt: livePermissionPrompt, code, onBusy, warning, frame: selectedFrame, overlay = false, onLanguage }: Props) {
  const localPermissionPrompt = useRef(false);
  const permissionPrompt = livePermissionPrompt ?? localPermissionPrompt;
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const [phase, setPhase] = useState<keyof typeof titles>('starting');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [answerSource, setAnswerSource] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const level = useRef(new Animated.Value(0)).current;
  const lastMeterUpdate = useRef(0);
  const [showAnswer, setShowAnswer] = useState(false);
  const { height, width } = useWindowDimensions();
  const compact = height < 700 || width > height;
  const receive = useRef<((data: ArrayBuffer, rate: number) => void) | null>(null);
  const warn = useRef<((text: string) => void) | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setForeground(true);
      else if (state === 'background' || !permissionPrompt.current) setForeground(false);
    });
    return () => subscription.remove();
  }, [permissionPrompt]);
  useEffect(() => {
    if (foreground && warning && warning.announce !== false && Date.now() - warning.at < 10000) warn.current?.(warning.text);
  }, [warning, foreground]);
  const { stream } = useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16',
    onBuffer: buffer => {
      if (!receive.current) return;
      const now = Date.now();
      if (now - lastMeterUpdate.current >= 80) {
        lastMeterUpdate.current = now;
        Animated.timing(level, { toValue: microphoneLevel(new Int16Array(buffer.data)), duration: 90, useNativeDriver: true }).start();
      }
      receive.current(buffer.data, buffer.sampleRate);
    } });

  useEffect(() => {
    if (!foreground) { setPhase('paused'); return; }
    let operation = 0;
    let active = true;
    let speaking = false;
    let pending: AbortController | undefined;
    let resumeTimer: ReturnType<typeof setTimeout>;
    let snapshot: ArrayBuffer | null = null;
    let window: SpeechWindow | undefined;
    let savedFrame: Promise<number | null> | undefined;
    let snapshotRequest: AbortController | undefined;
    let listening = false;
    setError('');
    function stopMic() {
      receive.current = null;
      level.stopAnimation();
      level.setValue(0);
      listening = false;
      try { stream.stop(); } catch { /* Native resources can already be released on unmount. */ }
    }
    function failed(err: unknown) {
      if (!active) return;
      stopMic();
      onBusy?.(false);
      setError(err instanceof Error ? err.message : 'Voice questions are unavailable. Try again.');
      setPhase('error');
    }
    async function listen() {
      if (!active) return;
      window = undefined;
      snapshot = null;
      try {
        await stream.start();
        if (!active) { stopMic(); return; }
        setPhase('listening');
        listening = true;
        onBusy?.(false);
        receive.current = (data, rate) => {
          if (!selectedFrame && !latest?.current) return;
          if (!window || window.rate !== rate) window = new SpeechWindow(rate);
          const wasActive = window.active;
          const state = window.push(new Int16Array(data));
          if (!wasActive && window.active) {
            listening = false;
            onBusy?.(true);
            if (!selectedFrame) {
              snapshotRequest = new AbortController();
              const saving = snapshotRequest;
              const deadline = setTimeout(() => saving.abort(), 10000);
              savedFrame = fetch(normalizeServer(settings.server) + '/live/' + code + '/snapshot', { method: 'POST', signal: saving.signal })
                .then(async response => response.ok ? (await response.json()).frame_id as number : null)
                .catch(() => null).finally(() => clearTimeout(deadline));
            }
            setError('');
            snapshot = latest?.current ?? null;
            setPhase('hearing');
          }
          if (state === 'complete' && (snapshot || selectedFrame)) {
            const wav = window.wav();
            stopMic();
            const currentOperation = ++operation;
            void ask(wav, snapshot).catch(err => {
              if (!active || operation !== currentOperation) return;
              setError(err instanceof Error ? err.message : 'Could not answer. Please ask again.');
              resume();
            });
          }
        };
      } catch (err) { failed(err); }
    }
    function resume() {
      if (!active) return;
      clearTimeout(resumeTimer);
      speaking = false;
      onBusy?.(false);
      resumeTimer = setTimeout(() => void listen(), 400);
    }
    async function ask(wav: Uint8Array<ArrayBuffer>, frame: ArrayBuffer | null) {
      setPhase('transcribing');
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 240000);
      const key = 'live-question-' + Date.now();
      const audio = new File(Paths.cache, key + '.wav');
      const photo = new File(Paths.cache, key + '.jpg');
      try {
        audio.create(); audio.write(wav);
        const sound = wavUploadForm(audio, 'auto');
        const transcript = await postVoiceForm<{ text: string; language: string }>(settings.server, '/transcribe', sound, controller.signal);
        if (!active || controller.signal.aborted) return;
        // Show the recognizer's result even if it cannot be used, instead of silently dropping it.
        setQuestion(transcript.text.trim());
        const { text, language } = usableTranscript(transcript);
        onLanguage?.(language);
        setQuestion(text); setAnswer(''); setAnswerSource(''); setPhase('asking');
        const frameId = await savedFrame;
        if (!active || controller.signal.aborted) return;
        let reply: FrameReply | undefined;
        if (selectedFrame) {
          const data = await askSavedFrame(settings.server, selectedFrame, text, language, controller.signal);
          reply = { answer: data.answer, question_saved: data.question_saved, scene_status: 'generated', status: 'processed' };
        } else if (code) {
          const data = await askWhileLive(settings.server, code, frameId ?? null, text, language, controller.signal);
          if (!active || controller.signal.aborted) return;
          if (data.source !== 'upload') {
            setAnswerSource(data.source === 'history'
              ? data.captured_at ? 'Earlier frame · ' + new Date(data.captured_at).toLocaleTimeString() : 'Earlier frames'
              : 'Current view');
            reply = { answer: data.answer, question_saved: data.question_saved, scene_status: 'generated', status: 'processed' };
          }
        }
        if (!reply) {
          if (!frame) throw new Error('The camera frame is unavailable. Please ask again.');
          photo.create(); photo.write(new Uint8Array(frame));
          const form = new FormData();
          form.append('file', photo); form.append('question', text); form.append('save_question', 'true'); form.append('live_question', 'true');
          form.append('language', language);
          reply = await postVoiceForm<FrameReply>(settings.server, '/frames', form, controller.signal);
        }
        if (!active || controller.signal.aborted) return;
        if (reply.scene_status !== 'generated' || !reply.answer?.trim()) {
          throw new Error(reply.scene_status === 'disabled' ? 'Enable scene descriptions on the server.'
            : reply.status === 'skipped' ? 'The frame was unclear. Hold steady and try again.' : 'Could not get an answer from the vision server.');
        }
        setAnswer(reply.answer);
        if (reply.question_saved === false) setError("Answer available, but it could not be saved to dashboard history.");
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        if (!active || controller.signal.aborted) return;
        setPhase('speaking'); speaking = true;
        await speak(reply.answer, settings, language);
        if (active && !controller.signal.aborted) resume();
      } finally {
        clearTimeout(timeout);
        if (pending === controller) pending = undefined;
        if (audio.exists) audio.delete();
        if (photo.exists) photo.delete();
      }
    }
    warn.current = text => {
      // Never cancel an utterance, transcription, question, or its spoken answer.
      // Visual warnings remain available; speak only fresh warnings while idle.
      if (!active || !listening) return;
      const currentOperation = ++operation;
      pending?.abort();
      snapshotRequest?.abort();
      clearTimeout(resumeTimer);
      stopSpeech();
      stopMic(); onBusy?.(true); speaking = true; setPhase('speaking');
      void speak(text, settings).catch(err => {
        if (active) setError(err.message);
      }).finally(() => { if (active && operation === currentOperation) resume(); });
    };
    async function start() {
      setPhase('starting');
      permissionPrompt.current = true;
      try {
        const permission = await requestRecordingPermissionsAsync();
        if (!active) return;
        if (!permission.granted) throw new Error('Allow microphone access for Expo Go in Settings, then try again.');
      } finally { if (active) permissionPrompt.current = false; }
      await listen();
    }
    void start().catch(failed);
    return () => {
      active = false;
      permissionPrompt.current = false;
      pending?.abort();
      snapshotRequest?.abort();
      clearTimeout(resumeTimer);
      stopMic();
      warn.current = null;
      onBusy?.(false);
      if (speaking) stopSpeech();
    };
  }, [stream, latest, permissionPrompt, retry, settings.server, settings.rate, onLanguage, code, onBusy, selectedFrame, foreground]);

  if (overlay) return <View style={orbStyles.panel}>
    <VoiceOrb phase={phase} level={level} compact={compact} />
    <Text accessibilityLiveRegion="polite" style={orbStyles.title}>{phase === 'hearing' ? 'I can hear you' : titles[phase]}</Text>
    <Text style={orbStyles.hint}>{phase === 'listening' ? 'Ask aloud in English or Arabic' : phase === 'hearing' ? 'Pause when you finish your question' : phase === 'speaking' ? 'Tap below to stop reading' : 'Your camera stays live'}</Text>
    {!!error && <Text accessibilityRole="alert" numberOfLines={2} style={orbStyles.error}>{error}</Text>}
    <View style={orbStyles.actions}>
      {phase === 'error' && <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={orbStyles.action}><Text style={orbStyles.actionText}>Resume listening</Text></Pressable>}
      {phase === 'speaking' && <Pressable accessibilityRole="button" onPress={stopSpeech} style={orbStyles.action}><Ionicons name="stop-circle-outline" size={20} color="white" /><Text style={orbStyles.actionText}>Stop reading</Text></Pressable>}
      {(!!question || !!answer || !!error) && <Pressable accessibilityRole="button" accessibilityLabel="View question, answer and any errors" onPress={() => setShowAnswer(true)} style={orbStyles.action}><Ionicons name="chatbubble-outline" size={18} color="white" /><Text style={orbStyles.actionText}>Conversation</Text></Pressable>}
    </View>
    <Modal visible={showAnswer} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowAnswer(false)}>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#101D29' }}>
        <View style={orbStyles.sheetHeader}><Text accessibilityRole="header" style={orbStyles.title}>Conversation</Text><Pressable accessibilityRole="button" accessibilityLabel="Close conversation" onPress={() => setShowAnswer(false)} style={orbStyles.action}><Ionicons name="close" size={26} color="white" /></Pressable></View>
        <ScrollView contentContainerStyle={{ padding: 24, gap: 18 }}>
          {!!question && <><Text style={orbStyles.hint}>YOUR QUESTION</Text><Text selectable style={orbStyles.sheetText}>{question}</Text></>}
          {!!answerSource && <Text style={orbStyles.hint}>{answerSource}</Text>}
          {!!answer && <><Text style={orbStyles.hint}>ANSWER</Text><Text selectable style={orbStyles.sheetText}>{answer}</Text></>}
          {!!error && <Text style={orbStyles.error}>{error}</Text>}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </View>;

  return <View style={styles.panel}>
    <View style={styles.row}>
      <Ionicons name={phase === 'speaking' ? 'volume-high' : 'mic'} size={24} color={colors.teal} accessible={false} />
      <Text accessibilityRole="header" style={styles.status}>{titles[phase]}</Text>
    </View>
    {phase === 'listening' && !question && <Body>{selectedFrame
      ? 'Ask about this saved image, then pause. Try “What was on the table?”'
      : 'Ask about now or earlier, then pause. Try “What was there a minute ago?”'}</Body>}
    {!!question && <Text style={styles.question}>{question}</Text>}
    {!!answerSource && <Body>{answerSource}</Body>}
    {!!answer && <Text selectable style={styles.answer}>{answer}</Text>}
    <Notice text={error} />
    {phase === 'error' && <Button title="Resume listening" onPress={() => setRetry(value => value + 1)} />}
    {phase === 'speaking' && <Button title="Skip speech" secondary onPress={stopSpeech} />}
  </View>;
}

const styles = StyleSheet.create({
  panel: { padding: 18, gap: 12, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  status: { flex: 1, fontSize: 20, color: colors.ink, fontWeight: '700' },
  question: { fontSize: 16, lineHeight: 23, color: colors.muted },
  answer: { fontSize: 19, lineHeight: 28, color: colors.ink, fontWeight: '500' },
});

const orbStyles = StyleSheet.create({
  panel: { alignItems: 'center', paddingHorizontal: 18, paddingTop: 8, paddingBottom: 8, borderRadius: 28, backgroundColor: 'rgba(7, 17, 30, 0.88)', gap: 5, width: '100%' },
  title: { color: '#FFFFFF', fontSize: 20, fontWeight: '700', textAlign: 'center' },
  hint: { color: '#C3CFDC', fontSize: 13, lineHeight: 20, textAlign: 'center' },
  error: { color: '#FFCBBC', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  action: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actionText: { color: '#E1F8FF', fontSize: 14, fontWeight: '600' },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24 },
  sheetText: { color: 'white', fontSize: 19, lineHeight: 29 },
});
