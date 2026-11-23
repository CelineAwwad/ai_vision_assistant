import React, { useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, Text, TextInput, View } from 'react-native';
import { mediaDevices, MediaStream, RTCPeerConnection, RTCView } from 'react-native-webrtc';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import { Body, Button, Card, Heading, Notice, s } from '../components/ui';
import { postJSON, request, sessionHeader, transcribe } from '../services/api';
import { memorySession } from '../services/session';
import type { Settings } from '../types';

type Session = { id: string; view_code: string };
type SDP = { sdp: string; type: 'offer' | 'answer' };
type Answer = {
  answer?: string; tts_text?: string | null; status: string;
  scene_status?: string; scene_error?: { type: string }; quality?: { reasons: string[] };
  source?: { observed_at: string } | null;
};
type Camera = { peer: RTCPeerConnection; media: MediaStream; server: string; token: string; session?: Session };

async function offer(peer: RTCPeerConnection): Promise<SDP> {
  await peer.setLocalDescription(await peer.createOffer({}));
  for (let n = 0; n < 80 && peer.iceGatheringState !== 'complete'; n++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (peer.iceGatheringState !== 'complete' || !peer.localDescription?.sdp) {
    throw new Error('Camera connection could not find a network route.');
  }
  return { sdp: peer.localDescription.sdp, type: 'offer' };
}

function release(camera: Camera) {
  camera.peer.close();
  camera.media.getTracks().forEach(track => track.stop());
  if (camera.session) {
    void request(camera.server, '/live/' + camera.session.id,
      { method: 'DELETE', headers: sessionHeader(camera.token) }, 5000).catch(() => {});
  }
}

export default function Live({ settings, speak, stop }: {
  settings: Settings; speak: (text: string, language?: string) => void; stop: () => void;
}) {
  const { server } = settings;
  const camera = useRef<Camera | null>(null);
  const generation = useRef(0);
  const alive = useRef(true);
  const recording = useRef(false);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const working = useRef(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [session, setSession] = useState<Session | null>(null);
  const [streamURL, setStreamURL] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [sampling, setSampling] = useState(true);
  const [analysisStatus, setAnalysisStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [language, setLanguage] = useState<'en' | 'ar'>(settings.language === 'ar' ? 'ar' : 'en');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [tts, setTts] = useState('');
  const [answerLanguage, setAnswerLanguage] = useState<string>();
  const [source, setSource] = useState('');

  function closeCamera() {
    generation.current++;
    if (camera.current) release(camera.current);
    camera.current = null;
    if (alive.current) {
      setSession(null);
      setStreamURL('');
      setAnalysisStatus('');
    }
  }

  function cancelAudio() {
    if (expiry.current) clearTimeout(expiry.current);
    expiry.current = null;
    if (recording.current) {
      recording.current = false;
      void recorder.stop().catch(() => {}).finally(() => {
        void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      });
    }
    if (alive.current) setListening(false);
  }

  useEffect(() => {
    alive.current = true;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        closeCamera();
        cancelAudio();
        setStatus('Camera and microphone stopped when the app left the foreground.');
      }
    });
    return () => {
      alive.current = false;
      subscription.remove();
      closeCamera();
      cancelAudio();
    };
  }, [server, recorder]);

  useEffect(() => {
    if (!session) return;
    let released = false;
    async function poll() {
      const active = camera.current;
      if (!active || active.session !== session) return;
      try {
        const state = await request<{ camera: boolean; sampling: boolean; analysis: string }>(
          server, '/live/' + session!.id, { headers: sessionHeader(active.token) }, 4000);
        if (released) return;
        setStatus(state.camera ? 'Camera connected.' : 'Waiting for camera video…');
        setSampling(state.sampling);
        setAnalysisStatus(state.analysis);
      } catch {
        if (released) return;
        closeCamera();
        setStatus('Camera disconnected. Start a new session to reconnect.');
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 3500);
    return () => { released = true; clearInterval(timer); };
  }, [server, session]);

  async function task(work: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try { await work(); }
    catch (cause) {
      if (alive.current) {
        setStatus('');
        setError(cause instanceof Error ? cause.message : 'The request failed.');
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function startCamera() {
    void task(async () => {
      if (!server) throw new Error('Add your backend address in Settings.');
      if (camera.current) return;
      const current = ++generation.current;
      const available = await request<{ enabled: boolean }>(server, '/live/status');
      if (!available.enabled) throw new Error('Enable live video and multimedia memory on the backend.');
      const token = await memorySession(server);
      setStatus('Requesting camera access…');
      let media: MediaStream;
      try {
        media = await mediaDevices.getUserMedia({ audio: false,
          video: { facingMode: 'environment', width: 640, height: 480, frameRate: 15 } });
      } catch {
        throw new Error('Camera unavailable. Check the camera permission in system settings.');
      }
      if (generation.current !== current) { media.getTracks().forEach(track => track.stop()); return; }
      const peer = new RTCPeerConnection({ iceServers: [] });
      const active = { token, peer, media, server } as Camera;
      camera.current = active;
      try {
        for (const track of media.getVideoTracks()) peer.addTrack(track, media);
        active.session = await postJSON<Session>(server, '/live/sessions', token, {});
        if (generation.current !== current) { release(active); return; }
        const response = await postJSON<SDP>(server, '/live/' + active.session.id + '/publish', token, await offer(peer));
        if (generation.current !== current) { release(active); return; }
        await peer.setRemoteDescription(response);
        if (generation.current !== current) { release(active); return; }
        setSession(active.session);
        setStreamURL(media.toURL());
        setStatus('Connecting camera…');
      } catch (cause) {
        if (camera.current === active) closeCamera();
        throw cause;
      }
    });
  }

  function setAutoAnalysis(enabled: boolean) {
    const active = camera.current;
    if (!active?.session) return Promise.resolve();
    return postJSON(server, '/live/' + active.session.id + '/sampling',
      active.token, { enabled }).then(() => { if (alive.current) setSampling(enabled); });
  }

  function finishRecording(recordedLanguage: 'en' | 'ar') {
    if (!recording.current) return;
    recording.current = false;
    if (expiry.current) clearTimeout(expiry.current);
    expiry.current = null;
    setListening(false);
    const current = generation.current;
    void task(async () => {
      try { await recorder.stop(); } finally { await setAudioModeAsync({ allowsRecording: false }); }
      if (!recorder.uri) throw new Error('No recording was captured. Try again.');
      const file = new File(recorder.uri);
      try {
        if (!alive.current || generation.current !== current) return;
        setStatus('Transcribing…');
        const result = await transcribe(server, file, recordedLanguage);
        if (!alive.current || generation.current !== current) return;
        if (!result.text?.trim()) {
          setStatus('No speech was recognized. Repeat it or type your question.');
          return;
        }
        setQuestion(result.text.trim());
        setStatus('Review or edit the transcript, then choose where to ask.');
      } finally {
        if (file.exists) {
          try { file.delete(); } catch { /* The platform may already have evicted the cache file. */ }
        }
      }
    });
  }

  function startRecording() {
    void task(async () => {
      if (!server) throw new Error('Add your backend address in Settings.');
      const current = generation.current;
      if (!(await AudioModule.requestRecordingPermissionsAsync()).granted) {
        throw new Error('Microphone permission is off. Enable it in system settings or type a question.');
      }
      if (!alive.current || generation.current !== current) return;
      stop();
      if (camera.current && sampling) await setAutoAnalysis(false);
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      try {
        await recorder.prepareToRecordAsync();
        if (!alive.current || generation.current !== current) {
          await recorder.stop();
          await setAudioModeAsync({ allowsRecording: false });
          return;
        }
        recorder.record();
        recording.current = true;
        setQuestion('');
        setListening(true);
        setStatus('Listening…');
        expiry.current = setTimeout(() => finishRecording(language), 25000);
      } catch (cause) {
        await setAudioModeAsync({ allowsRecording: false });
        throw cause;
      }
    });
  }

  function ask(historical: boolean) {
    void task(async () => {
      const draft = question.trim();
      const current = generation.current;
      if (!server || !draft) return;
      const active = camera.current;
      if (!historical && !active?.session) throw new Error('Start the live camera before asking about its current view.');
      const token = await memorySession(server);
      stop();
      setAnswer('');
      setTts('');
      setSource('');
      setStatus(historical ? 'Searching saved observations…' : 'Analyzing the current camera view…');
      const path = historical ? '/memory/ask' : '/live/' + active!.session!.id + '/question';
      const result = await postJSON<Answer>(server, path, token, { question: draft, language }, 200000);
      if (!alive.current || generation.current !== current) return;
      if (!result.answer) {
        if (result.scene_status === 'disabled') throw new Error('Enable Qwen on the backend to ask about the camera view.');
        if (result.quality?.reasons?.length) throw new Error('Try a clearer camera view: ' + result.quality.reasons.join(', '));
        if (result.scene_error?.type.endsWith('Timeout')) throw new Error('Qwen took too long. Try again.');
        throw new Error('No usable answer was generated. Check the backend and try again.');
      }
      setAnswer(result.answer);
      setTts(result.tts_text || '');
      setAnswerLanguage(language);
      setSource(result.source?.observed_at ?? '');
      setStatus(result.status === 'not_found' ? 'No matching frame was found.' : 'Answer ready.');
      if (settings.autoSpeak && result.tts_text) speak(result.tts_text, language);
    });
  }

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
    <Text accessibilityRole="header" style={s.title}>Live camera</Text>
    <Card>
      {streamURL && <RTCView accessibilityLabel="Live camera preview" streamURL={streamURL}
        style={{ height: 220, borderRadius: 12 }} objectFit="contain" />}
      {session ? <>
        <Heading>Dashboard pairing code</Heading>
        <Text selectable accessibilityLabel="Dashboard pairing code">{session.view_code}</Text>
        <Body>Share this code only with the person viewing your camera.</Body>
        <Body>{analysisStatus}</Body>
        <Button title={sampling ? 'Pause automatic analysis' : 'Resume automatic analysis'}
          secondary disabled={busy || listening} onPress={() => void task(() => setAutoAnalysis(!sampling))} />
        <Button title="Stop camera" onPress={() => { closeCamera(); setStatus('Camera stopped.'); }} />
      </> : <Button title="Start live camera" busy={busy} disabled={listening} onPress={startCamera} />}
    </Card>
    <Card>
      <Heading>Ask a question</Heading>
      <View style={s.row}>
        <Button title="English" secondary={language !== 'en'} disabled={listening || busy} onPress={() => setLanguage('en')} />
        <Button title="Arabic" secondary={language !== 'ar'} disabled={listening || busy} onPress={() => setLanguage('ar')} />
      </View>
      <Button title={listening ? 'Stop recording' : 'Record question'} disabled={busy}
        onPress={() => { if (listening) finishRecording(language); else startRecording(); }} />
      <TextInput accessibilityLabel="Question transcript" multiline style={s.input} maxLength={500}
        placeholder="Speak or type a question" value={question} onChangeText={setQuestion} editable={!busy && !listening} />
      <Button title="Ask about current scene" disabled={!session || !question.trim() || busy || listening}
        onPress={() => ask(false)} />
      <Button title="Ask about history" secondary disabled={!question.trim() || busy || listening}
        onPress={() => ask(true)} />
      <Text accessibilityLiveRegion="polite">{status}</Text>
      <Notice text={error} />
      {answer && <><Heading>Answer</Heading><Body>{answer}</Body>
        {source && <Body>Stored frame from {new Date(source).toLocaleString()}</Body>}
        {tts && <Button title="Speak answer" disabled={listening} onPress={() => speak(tts, answerLanguage)} />}
        <Button title="Stop reading" secondary onPress={stop} />
      </>}
    </Card>
  </ScrollView>;
}
