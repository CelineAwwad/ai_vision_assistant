import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import * as Speech from 'expo-speech';
import type { Settings } from '../types';
import { postVoiceForm, wavUploadForm } from '../services/voice';
import { SpeechWindow, isCameraQuestion } from '../services/listening';
import { Body, Button, colors, Notice } from './ui';

type Props = { settings: Settings; latest: React.RefObject<ArrayBuffer | null>; permissionPrompt: React.RefObject<boolean> };
const titles = {
  starting: 'Opening microphone', listening: 'Listening for a question', hearing: 'Listening to you',
  transcribing: 'Understanding your question', asking: 'Looking at the scene', speaking: 'Reading your answer', error: 'Listening paused',
};

export function VoiceQuestion({ settings, latest, permissionPrompt }: Props) {
  const [phase, setPhase] = useState<keyof typeof titles>('starting');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const receive = useRef<((data: ArrayBuffer, rate: number) => void) | null>(null);
  const { stream } = useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16',
    onBuffer: buffer => receive.current?.(buffer.data, buffer.sampleRate) });

  useEffect(() => {
    const language = settings.language === 'ar' ? 'ar' : 'en';
    let active = true;
    let speaking = false;
    let pending: AbortController | undefined;
    let resumeTimer: ReturnType<typeof setTimeout>;
    let snapshot: ArrayBuffer | null = null;
    let window: SpeechWindow | undefined;
    setError('');
    function stopMic() {
      receive.current = null;
      try { stream.stop(); } catch { /* Native resources can already be released on unmount. */ }
    }
    function failed(err: unknown) {
      if (!active) return;
      stopMic();
      setError(err instanceof Error ? err.message : 'Voice questions are unavailable. Try again.');
      setPhase('error');
    }
    async function listen() {
      if (!active) return;
      window = undefined;
      snapshot = null;
      try {
        await stream.start();
        if (!active) return;
        setPhase('listening');
        receive.current = (data, rate) => {
          if (!latest.current) return;
          if (!window || window.rate !== rate) window = new SpeechWindow(rate);
          const wasActive = window.active;
          const state = window.push(new Int16Array(data));
          if (!wasActive && window.active) {
            setError('');
            snapshot = latest.current;
            setPhase('hearing');
          }
          if (state === 'complete' && snapshot) {
            const wav = window.wav();
            stopMic();
            void ask(wav, snapshot).catch(err => {
              if (!active) return;
              setError(err instanceof Error ? err.message : 'Could not answer. Please ask again.');
              resume();
            });
          }
        };
      } catch (err) { failed(err); }
    }
    function resume() {
      if (!active) return;
      speaking = false;
      resumeTimer = setTimeout(() => void listen(), 400);
    }
    async function ask(wav: Uint8Array<ArrayBuffer>, frame: ArrayBuffer) {
      setPhase('transcribing');
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 240000);
      const key = 'live-question-' + Date.now();
      const audio = new File(Paths.cache, key + '.wav');
      const photo = new File(Paths.cache, key + '.jpg');
      try {
        audio.create(); audio.write(wav);
        const sound = wavUploadForm(audio, language);
        const transcript = await postVoiceForm<{ text: string; language: string }>(settings.server, '/transcribe', sound, controller.signal);
        if (!active) return;
        const text = transcript.text.trim();
        if (!isCameraQuestion(text)) { resume(); return; }
        setQuestion(text); setAnswer(''); setPhase('asking');
        photo.create(); photo.write(new Uint8Array(frame));
        const form = new FormData();
        form.append('file', photo); form.append('question', text); form.append('save_question', 'true'); form.append('live_question', 'true');
        form.append('language', language);
        const reply = await postVoiceForm<{ answer?: string; question_saved?: boolean; scene_status: string; status: string }>(settings.server, '/frames', form, controller.signal);
        if (!active) return;
        if (reply.scene_status !== 'generated' || !reply.answer?.trim()) {
          throw new Error(reply.scene_status === 'disabled' ? 'Enable scene descriptions on the server.'
            : reply.status === 'skipped' ? 'The frame was unclear. Hold steady and try again.' : 'Could not get an answer from the vision server.');
        }
        setAnswer(reply.answer);
        if (reply.question_saved === false) setError("Answer available, but it could not be saved to dashboard history.");
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        if (!active) return;
        setPhase('speaking'); speaking = true;
        Speech.speak(reply.answer, { rate: settings.rate, language: settings.language,
          onDone: resume, onStopped: resume, onError: () => failed(new Error('Playback failed. Your answer is shown below.')) });
      } finally {
        clearTimeout(timeout);
        pending = undefined;
        if (audio.exists) audio.delete();
        if (photo.exists) photo.delete();
      }
    }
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
      clearTimeout(resumeTimer);
      stopMic();
      if (speaking) void Speech.stop();
    };
  }, [stream, latest, permissionPrompt, retry, settings.server, settings.rate, settings.language]);

  return <View style={styles.panel}>
    <View style={styles.row}>
      <Ionicons name={phase === 'speaking' ? 'volume-high' : 'mic'} size={24} color={colors.teal} accessible={false} />
      <Text accessibilityRole="header" style={styles.status}>{titles[phase]}</Text>
    </View>
    {phase === 'listening' && !question && <Body>Ask aloud, then pause. Try “What’s in front of me?”</Body>}
    {!!question && <Text style={styles.question}>{question}</Text>}
    {!!answer && <Text selectable style={styles.answer}>{answer}</Text>}
    <Notice text={error} />
    {phase === 'error' && <Button title="Resume listening" onPress={() => setRetry(value => value + 1)} />}
    {phase === 'speaking' && <Button title="Skip spoken answer" secondary onPress={() => void Speech.stop()} />}
  </View>;
}

const styles = StyleSheet.create({
  panel: { padding: 18, gap: 12, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  status: { flex: 1, fontSize: 20, color: colors.ink, fontWeight: '700' },
  question: { fontSize: 16, lineHeight: 23, color: colors.muted },
  answer: { fontSize: 19, lineHeight: 28, color: colors.ink, fontWeight: '500' },
});
