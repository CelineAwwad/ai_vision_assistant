import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { useCameraPermissions } from 'expo-camera';
import { JpegCamera } from '../components/JpegCamera';

import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import { Body, Button, Card, Heading, Notice, s } from '../components/ui';
import { postJSON, request, sessionHeader, transcribe } from '../services/api';
import { obstacleMessage, type ObstacleWarning } from '../services/obstacleWarnings';
import { memorySession } from '../services/session';
import type { Settings } from '../types';

type Session = { id: string; view_code: string };
type Answer = {
  answer?: string; tts_text?: string | null; status: string;
  scene_status?: string; scene_error?: { type: string }; quality?: { reasons: string[] };
  source?: { observed_at: string } | null;
};
type Camera = { server: string; token: string; session?: Session };

function release(camera: Camera) {
  if (camera.session) {
    void request(camera.server, '/live/' + camera.session.id,
      { method: 'DELETE', headers: sessionHeader(camera.token) }, 5000).catch(() => {});
  }
}

export default function Live({ settings, speak, stop }: {
  settings: Settings; speak: (text: string, language?: string, onlyWhenIdle?: boolean) => void; stop: () => void;
}) {
  const { server } = settings;
  const [, requestCameraPermission] = useCameraPermissions();
  const [consent, setConsent] = useState(false);
  const connected = useRef(false);
  const feedback = useRef(speak);
  feedback.current = speak;
  const [warning, setWarning] = useState('');
  const [obstacleNotice, setObstacleNotice] = useState('');
  const lastObstacle = useRef('');
  const interactionLanguage = useRef<'en' | 'ar'>(settings.language === 'ar' ? 'ar' : 'en');
  const announced = useRef('');
  const camera = useRef<Camera | null>(null);
  const generation = useRef(0);
  const alive = useRef(true);
  const recording = useRef(false);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const working = useRef(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [sampling, setSampling] = useState(true);
  const [analysisStatus, setAnalysisStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [detectedLanguage, setDetectedLanguage] = useState<'en' | 'ar'>();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [tts, setTts] = useState('');
  const [answerLanguage, setAnswerLanguage] = useState<string>();
  const [source, setSource] = useState('');

  const closeCamera = useCallback(() => {
    generation.current++;
    connected.current = false;
    if (camera.current) release(camera.current);
    camera.current = null;
    if (alive.current) {
      setConsent(false);
      setWarning('');
      setObstacleNotice('');
      setSession(null);
      setAnalysisStatus('');
    }
  }, []);

  const reportCamera = useCallback((message: string, failed?: boolean) => {
    if (failed) {
      closeCamera();
      AccessibilityInfo.announceForAccessibility(message);
    } else if (message === 'Camera connected.') {
      if (connected.current) return;
      connected.current = true;
      feedback.current('Assistant started. Saving is off.', 'en');
    }
    setStatus(message);
  }, [closeCamera]);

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
        const state = await request<{ camera: boolean; sampling: boolean; analysis: string; obstacle?: ObstacleWarning | null; warning?: { id: string; label: string | null; language: "en" | "ar" } | null }>(
          server, '/live/' + session!.id, { headers: sessionHeader(active.token) }, 4000);
        if (released) return;
        if (!working.current && !recording.current) {
          setStatus(state.camera ? 'Camera connected.' : 'Waiting for camera video…');
        }
        setSampling(state.sampling);
        setAnalysisStatus(state.analysis);
        let newObstacle = false;
        if (!state.obstacle) setObstacleNotice('');
        else if (!working.current && !recording.current && lastObstacle.current !== state.obstacle.id) {
          lastObstacle.current = state.obstacle.id;
          const language = interactionLanguage.current;
          const line = obstacleMessage(state.obstacle, language);
          setObstacleNotice(line);
          feedback.current(line, language, true);
          newObstacle = true;
        }
        if (!state.warning) setWarning('');
        else if (announced.current !== state.warning.id) {
          announced.current = state.warning.id;
          const signLanguage = state.warning.language;
          const label = state.warning.label;
          const line = signLanguage === 'ar'
            ? (label ? 'نص لافتة. قرأت: ' + label : 'قد تكون هناك لافتة، لكن النص غير واضح.')
            : (label ? 'Sign text. I read: ' + label : "There may be a sign, but I couldn't read it clearly.");
          setWarning(line);
          if (!newObstacle && !working.current && !recording.current) {
            feedback.current(line, signLanguage, true);
          }
        }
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
        const message = cause instanceof Error ? cause.message : 'The request failed.';
        setError(message);
        AccessibilityInfo.announceForAccessibility(message);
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
      if (!(await requestCameraPermission()).granted) {
        throw new Error('Camera permission is off. Enable it in system settings.');
      }
      if (generation.current !== current) return;
      const active: Camera = { token, server };
      active.session = await postJSON<Session>(server, '/live/sessions', token,
        { storage_consent: false, sign_alerts: true, obstacle_alerts: true });
      if (generation.current !== current) { release(active); return; }
      camera.current = active;
      setSession(active.session);
      setStatus('Connecting camera…');
    });
  }

  function setAutoAnalysis(enabled: boolean) {
    const active = camera.current;
    if (!active?.session) return Promise.resolve();
    return postJSON<{ sampling: boolean }>(server, '/live/' + active.session.id + '/sampling',
      active.token, { enabled }).then(state => {
      if (alive.current) setSampling(state.sampling);
    });
  }

  function finishRecording() {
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
        const result = await transcribe(server, file, 'auto', true);
        if (!alive.current || generation.current !== current) return;
        if (!result.text?.trim() || (result.language !== 'en' && result.language !== 'ar')) {
          const message = 'Speech was unclear or unsupported. Please repeat or type your question.';
          setStatus(message);
          speak(message, 'en');
          await setAutoAnalysis(true);
          return;
        }
        interactionLanguage.current = result.language;
        setDetectedLanguage(result.language);
        setQuestion(result.text.trim());
        setStatus('Review or edit the transcript, then choose where to ask.');
        speak(result.text.trim(), result.language);
      } catch (cause) {
        if (alive.current && generation.current === current) await setAutoAnalysis(true).catch(() => {});
        throw cause;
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
        setAnswer('');
        setTts('');
        setSource('');
        setDetectedLanguage(undefined);
        setListening(true);
        setStatus('Listening…');
        expiry.current = setTimeout(finishRecording, 25000);
      } catch (cause) {
        await setAudioModeAsync({ allowsRecording: false });
        throw cause;
      }
    });
  }

  function ask(historical: boolean) {
    void task(async () => {
      const draft = question.trim();
      const language = detectedLanguage ?? (/[\u0600-\u06ff]/.test(draft) ? 'ar' : 'en');
      const current = generation.current;
      if (!server || !draft) return;
      interactionLanguage.current = language;
      const active = camera.current;
      if (!historical && !active?.session) throw new Error('Start the live camera before asking about its current view.');
      const token = await memorySession(server);
      stop();
      setAnswer('');
      setTts('');
      setSource('');
      setStatus(historical ? 'Searching saved observations…' : 'Analyzing the current camera view…');
      if (active && sampling) await setAutoAnalysis(false);
      const path = historical ? '/memory/ask' : '/live/' + active!.session!.id + '/question';
      let result: Answer;
      try {
        result = await postJSON<Answer>(server, path, token, { question: draft, language }, 200000);
      } finally {
        if (active && camera.current === active) await setAutoAnalysis(true).catch(() => {});
      }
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
      if (result.tts_text || result.answer) speak(result.tts_text || result.answer, language);
    });
  }

  function changeConsent(enabled: boolean) {
    const active = camera.current;
    if (!active?.session) return;
    void task(async () => {
      const result = await postJSON<{ storage_consent: boolean; sampling: boolean }>(
        server, '/live/' + active.session!.id + '/consent', active.token, { enabled });
      if (camera.current !== active) return;
      setConsent(result.storage_consent);
      setSampling(result.sampling);
      speak(result.storage_consent ? 'Saving is on.' : 'Saving is off.', 'en');
    });
  }

  return <View style={{ flex: 1 }}>
    <View style={{ padding: 16, gap: 8 }}>
      {!session ? <Button title="Start Assistant" busy={busy} onPress={startCamera}
        hint="Starts the camera and live stream. Saving stays off." />
        : <>
          <Button title={listening ? 'Stop recording' : 'Record question'} disabled={busy || !connected.current}
            hint={listening ? 'Transcribes your question so you can confirm it' : 'Records an English or Arabic question'}
            onPress={() => { if (listening) finishRecording(); else startRecording(); }} />
          {!busy && !listening && !!question.trim() && !answer &&
            <Button title="Ask question" onPress={() => ask(false)} hint="Submits the transcript about the camera view" />}
          <Button title="Stop Assistant" secondary hint="Stops the camera and microphone"
            onPress={() => { closeCamera(); cancelAudio(); stop(); setStatus('Assistant stopped.'); AccessibilityInfo.announceForAccessibility('Assistant stopped.'); }} />
          <View style={s.row}>
            <Switch value={consent} disabled={busy || listening} onValueChange={changeConsent}
              accessibilityLabel="Save camera observations" accessibilityHint="Enables saving useful face-blurred frames" />
            <Body>{consent ? 'Saving is on' : 'Saving is off'}</Body>
          </View>
        </>}
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
      {session && camera.current && <Card>
        <JpegCamera key={session.id} server={server} id={session.id} token={camera.current.token} onStatus={reportCamera} />
        <Heading>Dashboard pairing code</Heading>
        <Text selectable accessibilityLabel="Dashboard pairing code">{session.view_code}</Text>
        <Body>{analysisStatus}</Body>
        {obstacleNotice ? <Notice text={obstacleNotice} /> : null}
        <Body>Obstacle alerts use the camera view. Keep using your usual mobility aid.</Body>
        {warning ? <Notice text={warning} /> : null}
        {!sampling && !busy && !listening && <Button title="Resume automatic analysis" secondary
          onPress={() => void task(() => setAutoAnalysis(true))} />}
      </Card>}
      <Card>
      <Heading>Question and answer</Heading>
      <TextInput accessibilityLabel="Question transcript" multiline style={s.input} maxLength={500}
        placeholder="Speak or type a question" value={question} onChangeText={value => { setQuestion(value); setDetectedLanguage(undefined); }} editable={!busy && !listening} />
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
    </ScrollView>
  </View>;
}
