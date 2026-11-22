import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useMicrophone } from './useMicrophone';

type FrameResponse = {
  status?: string;
  scene_status?: string;
  scene_error?: { type: string } | null;
  answer?: string | null;
  tts_text?: string | null;
  detail?: string;
};

export function SceneDescription({ apiUrl }: { apiUrl: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [description, setDescription] = useState('');
  const [answer, setAnswer] = useState('');
  const [answerLanguage, setAnswerLanguage] = useState('en');
  const [language, setLanguage] = useState('auto');
  const [question, setQuestion] = useState('');
  const [voiceMessage, setVoiceMessage] = useState('');
  const voice = useMicrophone(transcribe);
  const [uploadMessage, setUploadMessage] = useState('');
  const [speechMessage, setSpeechMessage] = useState('');
  const [hasSpoken, setHasSpoken] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const request = useRef<AbortController | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const speech = typeof window.SpeechSynthesisUtterance === 'function'
    ? window.speechSynthesis
    : undefined;

  useEffect(() => () => {
    request.current?.abort();
    const wasSpeaking = utterance.current !== null;
    utterance.current = null;
    if (wasSpeaking) speech?.cancel();
  }, [speech]);

  function stopSpeech() {
    const wasSpeaking = utterance.current !== null;
    utterance.current = null;
    if (wasSpeaking) speech?.cancel();
    setSpeaking(false);
  }

  function speak(text = answer || description, lang = answer ? answerLanguage : 'en') {
    if (!speech || !text) return;
    stopSpeech();
    const next = new SpeechSynthesisUtterance(text);
    next.lang = lang;
    utterance.current = next;
    setSpeaking(true);
    setSpeechMessage('Speaking…');

    function finish(message: string) {
      if (utterance.current !== next) return;
      utterance.current = null;
      setSpeaking(false);
      setSpeechMessage(message);
    }

    next.onend = () => finish('Playback finished.');
    next.onerror = () => finish('Playback failed. Check that a speech voice is available and try again.');
    try {
      speech.speak(next);
      setHasSpoken(true);
    } catch {
      finish('Playback failed. Check that a speech voice is available and try again.');
    }
  }

  function responseError(result: { detail?: unknown }, status: number) {
    return typeof result.detail === 'string' ? result.detail : 'Request failed (HTTP ' + status + ').';
  }

  async function transcribe(audio: Blob) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setVoiceMessage('Transcribing audio…');
    const body = new FormData();
    body.append('file', audio, 'recording');
    body.append('language', language);
    let spokenQuestion = '';
    let detectedLanguage = 'en';
    try {
      const response = await fetch(apiUrl + '/transcribe', {
        method: 'POST', body, signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok) {
        setVoiceMessage(responseError(result, response.status));
        return;
      }
      spokenQuestion = typeof result.text === 'string' ? result.text.trim() : '';
      detectedLanguage = result.language === 'ar' ? 'ar' : 'en';
      if (!spokenQuestion) {
        setVoiceMessage('No speech was recognized. Try again.');
        return;
      }
      setQuestion(spokenQuestion);
      const command = spokenQuestion.toLowerCase().replace(/[.!?؟،。]+$/, '').trim();
      if (command === 'stop speaking' || command === 'توقف عن الكلام' || command === 'توقف عن التحدث') {
        stopSpeech();
        setSpeechMessage('Playback stopped.');
        setVoiceMessage('Stop command recognized.');
        return;
      }
      setVoiceMessage(file ? 'Question transcribed.' : 'Question transcribed. Select an image to ask it.');
    } catch {
      if (!controller.signal.aborted) setVoiceMessage('Transcription failed. Check the backend and try again.');
      return;
    } finally {
      if (request.current === controller) request.current = null;
    }
    if (file && !controller.signal.aborted) {
      await requestImage(spokenQuestion, detectedLanguage, true);
    }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void requestImage();
  }

  async function requestImage(asked?: string, lang = 'en', readAnswer = false) {
    if (!file || request.current) return;
    if (asked !== undefined && (!asked.trim() || asked.trim().length > 500)) {
      setUploadMessage('Enter a question of 1 to 500 characters.');
      return;
    }

    stopSpeech();
    setHasSpoken(false);
    setDescription('');
    setAnswer('');
    setSpeechMessage('');

    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      setUploadMessage('Choose a nonempty JPEG or PNG up to 10 MiB.');
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setUploadMessage(asked ? 'Answering question…' : 'Analyzing image…');

    const body = new FormData();
    body.append('file', file);
    if (asked) {
      body.append('question', asked.trim());
      body.append('language', lang);
    }
    try {
      const response = await fetch(apiUrl + '/frames', {
        method: 'POST',
        body,
        signal: controller.signal,
      });
      const result = await response.json() as FrameResponse;
      if (!response.ok) {
        setUploadMessage(typeof result.detail === 'string'
          ? result.detail
          : 'Image request failed (HTTP ' + response.status + ').');
        return;
      }

      const text = result.tts_text?.trim();
      if (asked && result.scene_status === 'generated' && text && result.answer) {
        setAnswer(text);
        setAnswerLanguage(lang);
        setUploadMessage('Answer ready.');
        if (readAnswer) speak(text, lang);
      } else if (asked && result.scene_error?.type.endsWith('Timeout')) {
        setUploadMessage('Qwen timed out. Try a smaller image or a shorter question.');
      } else if (asked && result.scene_error?.type === 'MemoryError') {
        setUploadMessage('There is not enough available RAM for Qwen.');
      } else if (asked && result.scene_status === 'disabled') {
        setUploadMessage('Qwen is disabled on the backend.');
      } else if (asked && result.status !== 'skipped') {
        setUploadMessage('Qwen could not answer. Check the local Qwen service and try again.');
      } else if (result.status === 'processed' && text) {
        setDescription(text);
        setUploadMessage('Description ready.');
      } else if (result.status === 'skipped') {
        setUploadMessage('Image did not pass the quality checks. Try a clear, well-lit image.');
      } else if (result.status === 'processed' && result.scene_status === 'disabled') {
        setUploadMessage('Scene descriptions are disabled on the backend.');
      } else {
        setUploadMessage('No scene description was generated. Check the backend and Qwen service or try another image.');
      }
    } catch {
      if (!controller.signal.aborted) {
        setUploadMessage('Could not read a response from the backend. Check the connection and try again.');
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <section aria-labelledby="scene-description-heading">
      <h2 id="scene-description-heading">Describe an image</h2>
      <form onSubmit={upload}>
        <label htmlFor="scene-image">Image (JPEG or PNG, up to 10 MiB)</label>
        <p>
          <input id="scene-image" type="file" accept="image/jpeg,image/png"
            disabled={loading || voice.phase !== 'idle'} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </p>
        <button type="submit" disabled={!file || loading || voice.phase !== 'idle'}>Get Description</button>
      </form>
      <form onSubmit={event => {
        event.preventDefault();
        const questionLanguage = /\p{Script=Arabic}/u.test(question) ? 'ar' : 'en';
        void requestImage(question, language === 'auto' ? questionLanguage : language);
      }}>
        <p>
          <label htmlFor="speech-language">Language </label>
          <select id="speech-language" value={language} disabled={loading || voice.phase !== 'idle'}
            onChange={event => setLanguage(event.target.value)}>
            <option value="auto">Detect speech language</option>
            <option value="en">English</option>
            <option value="ar">Arabic</option>
          </select>
        </p>
        {voice.supported ? (
          <button type="button" disabled={loading || voice.phase === 'permission' || voice.phase === 'finishing'}
            onClick={() => {
              if (voice.phase === 'recording') voice.stop();
              else {
                stopSpeech();
                setSpeechMessage('');
                setVoiceMessage('');
                void voice.start();
              }
            }}>
            {voice.phase === 'recording' ? 'Stop Listening' : 'Start Listening'}
          </button>
        ) : <p>Microphone recording is unavailable. Use HTTPS or localhost, or type a question.</p>}
        <p role="status">
          {voice.error || (voice.phase === 'permission' ? 'Waiting for microphone permission…'
            : voice.phase === 'recording' ? 'Listening…' : voiceMessage)}
        </p>
        <p>
          <label htmlFor="image-question">Question about the image </label>
          <textarea id="image-question" value={question} dir="auto" rows={3} maxLength={500}
            disabled={loading || voice.phase !== 'idle'}
            onChange={event => setQuestion(event.target.value)} />
        </p>
        <button type="submit" disabled={!file || !question.trim() || loading || voice.phase !== 'idle'}>
          Ask Question
        </button>
      </form>
      <p role="status">{uploadMessage}</p>
      {answer && <p dir="auto" lang={answerLanguage}>{answer}</p>}
      {description && <p>{description}</p>}
      {!speech && <p>Speech playback is unavailable in this browser.</p>}
      {(description || answer) && speech && (
        <div>
          <button type="button" onClick={() => speak()} disabled={speaking || voice.phase !== 'idle'}>{answer ? 'Speak Answer' : 'Speak Description'}</button>{' '}
          <button type="button" onClick={() => {
            stopSpeech();
            setSpeechMessage('Playback stopped.');
          }} disabled={!speaking}>Stop</button>{' '}
          <button type="button" onClick={() => speak()} disabled={!hasSpoken || voice.phase !== 'idle'}>Replay</button>
        </div>
      )}
      <p role="status">{speechMessage}</p>
    </section>
  );
}
