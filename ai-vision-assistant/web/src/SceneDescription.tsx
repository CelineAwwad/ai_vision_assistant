import { answerUtterance } from './answerSpeech';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useMicrophone } from './useMicrophone';
import { getMemorySession, memoryHeaders, MemoryPanel } from './MemoryPanel';
import type { MemoryQuery } from './MemoryPanel';

type FrameResponse = {
  status?: string;
  scene_status?: string;
  scene_error?: { type: string } | null;
  answer?: string | null;
  tts_text?: string | null;
  detail?: string;
  quality?: { reasons?: string[] } | null;
  storage_reason?: string;
  storage_status?: string;
};

export function SceneDescription({ apiUrl }: { apiUrl: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [description, setDescription] = useState('');
  const [answer, setAnswer] = useState('');
  const [answerLanguage, setAnswerLanguage] = useState('en');
  const [language, setLanguage] = useState('auto');
  const [question, setQuestion] = useState('');
  const [memorySession, setMemorySession] = useState('');
  const [memoryRevision, setMemoryRevision] = useState(0);
  const [answerSource, setAnswerSource] = useState<string | null>(null);
  const [uncertainty, setUncertainty] = useState('');
  const [voiceMessage, setVoiceMessage] = useState('');
  const voice = useMicrophone(transcribe);
  const [uploadMessage, setUploadMessage] = useState('');
  const [speechMessage, setSpeechMessage] = useState('');
  const [hasSpoken, setHasSpoken] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const request = useRef<AbortController | null>(null);
  const [speechRate, setSpeechRate] = useState(0.9);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const speech = typeof window.SpeechSynthesisUtterance === 'function'
    ? window.speechSynthesis
    : undefined;

  useEffect(() => {
    if (!file || !['image/jpeg', 'image/png'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(apiUrl + '/memory/status', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(config => {
        if (config?.enabled && !controller.signal.aborted) setMemorySession(getMemorySession());
      }).catch(() => { /* The existing upload flow also works without multimedia memory. */ });
    return () => controller.abort();
  }, [apiUrl]);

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
    const next = answerUtterance(text, lang, speechRate);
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
    try {
      const response = await fetch(apiUrl + '/transcribe', {
        method: 'POST', body, signal: controller.signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setVoiceMessage(responseError(result, response.status));
        return;
      }
      const spokenQuestion = typeof result.text === 'string' ? result.text.trim() : '';
      if (!spokenQuestion) {
        setVoiceMessage('I couldn’t understand that recording. Please repeat or type your question.');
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
      setVoiceMessage('Review or edit your transcript, then choose Ask Question.');
    } catch {
      if (!controller.signal.aborted) setVoiceMessage('Transcription failed. Check the backend and try again.');
      return;
    } finally {
      if (request.current === controller) request.current = null;
    }
    // The question form is the only action that sends the transcript for an answer.
  }

  function questionLanguage(text: string) {
    if (language !== 'auto') return language;
    return /\p{Script=Arabic}/u.test(text) ? 'ar' : 'en';
  }

  async function askHistory(query: MemoryQuery) {
    if (!memorySession || request.current || voice.phase !== 'idle') return;
    const controller = new AbortController();
    request.current = controller;
    const lang = questionLanguage(query.question);
    stopSpeech();
    setHasSpoken(false);
    setSpeechMessage('');
    setAnswer('');
    setDescription('');
    setUncertainty('');
    setAnswerSource(null);
    setLoading(true);
    setUploadMessage('Searching stored frames…');
    try {
      const response = await fetch(apiUrl + '/memory/ask', {
        method: 'POST',
        signal: controller.signal,
        headers: { ...memoryHeaders(memorySession), 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...query, language: lang }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setUploadMessage(responseError(result, response.status));
      } else if (result.status === 'not_found' || result.status === 'insufficient') {
        setUncertainty(result.answer);
        setUploadMessage(result.status === 'not_found'
          ? 'No relevant stored frame found.' : 'The stored image cannot answer this question.');
      } else if (result.status === 'answered' && result.tts_text && result.source?.observed_at) {
        setAnswer(result.tts_text);
        setAnswerLanguage(lang);
        setAnswerSource(result.source.observed_at);
        setUploadMessage(result.history_saved ? 'Historical answer ready.' : 'Answer ready. History could not be saved.');
        setMemoryRevision(value => value + 1);
      } else {
        setUploadMessage('No usable answer was returned for the stored image.');
      }
    } catch {
      if (!controller.signal.aborted) setUploadMessage('Could not reach the multimedia memory service.');
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void requestImage();
  }

  async function requestImage(asked?: string, lang = 'en') {
    if (!file || request.current) return;
    if (asked !== undefined && (!asked.trim() || asked.trim().length > 500)) {
      setUploadMessage('Enter a question of 1 to 500 characters.');
      return;
    }

    stopSpeech();
    setHasSpoken(false);
    setDescription('');
    setAnswer('');
    setUncertainty('');
    setAnswerSource(null);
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
        headers: memorySession && !asked ? memoryHeaders(memorySession) : undefined,
        body,
        signal: controller.signal,
      });
      const result = await response.json().catch(() => ({})) as FrameResponse;
      if (!response.ok) {
        setUploadMessage(typeof result.detail === 'string'
          ? result.detail
          : 'Image request failed (HTTP ' + response.status + ').');
        return;
      }

      if (memorySession && !asked && result.storage_status === 'saved') {
        setMemoryRevision(value => value + 1);
      }
      const text = result.tts_text?.trim();
      if (asked && result.scene_status === 'generated' && text && result.answer) {
        setAnswer(text);
        setAnswerLanguage(lang);
        setUploadMessage('Answer ready.');
        // The answer is available to the existing playback controls.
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
        const reasons = result.quality?.reasons ?? [];
        if (reasons.includes('duplicate')) {
          setUploadMessage('This frame matches the last stored image. No duplicate was saved.');
        } else {
          const details = reasons.map(reason => ({ blurry: 'blurry', too_dark: 'too dark', too_bright: 'too bright' })[reason] || reason);
          setUploadMessage(details.length
            ? 'Image skipped (' + details.join(', ') + '). Try a clear, well-lit image.'
            : 'Image did not pass the quality checks. Try a clear, well-lit image.');
        }
      } else if (result.storage_reason === 'no_visual_evidence') {
        setUploadMessage('There was not enough visual information to save this image.');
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

  const hasResponse = Boolean(answer || description);
  const controlsBusy = loading || voice.phase !== 'idle';
  const visiblePreview = preview && preview.file === file ? preview.url : null;
  const listening = voice.phase === 'recording';

  return (
    <div className="workspace-grid">
      <section className="card tool-card upload-card" aria-labelledby="scene-description-heading">
        <header className="card-heading">
          <span className="icon-tile" aria-hidden="true"><i className="glyph glyph--image" /></span>
          <div>
            <h2 id="scene-description-heading">Describe an image</h2>
            <p>Choose an image you have permission to use. With memory enabled, Get Description may save it after face blurring.</p>
          </div>
        </header>
        <form className="card-form" onSubmit={upload}>
          <div className="upload-picker">
            <input id="scene-image" className="visually-hidden" type="file" accept="image/jpeg,image/png"
              aria-describedby="image-formats" disabled={controlsBusy}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            <label className="upload-area" htmlFor="scene-image">
              {visiblePreview ? (
                <img className="upload-preview" src={visiblePreview} alt="Selected image preview" />
              ) : (
                <span className="upload-glyph" aria-hidden="true">↑</span>
              )}
              <span className="upload-action">{file ? 'Choose another image' : 'Choose an image'}</span>
              {file && <span className="upload-filename" dir="auto">{file.name}</span>}
              <span className="upload-hint" id="image-formats">JPEG or PNG · Up to 10 MiB</span>
            </label>
          </div>
          <button className="button button--primary card-submit" type="submit" disabled={!file || controlsBusy}>
            {loading && uploadMessage.startsWith('Analyzing') && <span className="spinner" aria-hidden="true" />}
            Get Description
          </button>
        </form>
      </section>

      <section className="card tool-card question-card" aria-labelledby="question-heading">
        <header className="card-heading">
          <span className="icon-tile icon-tile--sage" aria-hidden="true"><i className="glyph glyph--mic" /></span>
          <div>
            <h2 id="question-heading">Ask a question</h2>
            <p>Speak or type a question about your image.</p>
          </div>
        </header>
        <form className="card-form" onSubmit={event => {
          event.preventDefault();
          void requestImage(question, questionLanguage(question));
        }}>
          <div className="voice-settings">
            <div className="field">
              <label htmlFor="speech-language">Language</label>
              <select id="speech-language" value={language} disabled={controlsBusy}
                onChange={event => setLanguage(event.target.value)}>
                <option value="auto">Detect speech language</option>
                <option value="en">English</option>
                <option value="ar">Arabic</option>
              </select>
            </div>
            {voice.supported ? (
              <button className={`button button--mic${listening ? ' button--listening' : ''}`} type="button"
                disabled={loading || voice.phase === 'permission' || voice.phase === 'finishing'}
                onClick={() => {
                  if (listening) voice.stop();
                  else {
                    stopSpeech();
                    setSpeechMessage('');
                    setVoiceMessage('');
                    setQuestion('');
                    void voice.start();
                  }
                }}>
                <i className={`glyph ${listening ? 'glyph--stop' : 'glyph--mic'}`} aria-hidden="true" />
                {listening ? 'Stop Listening' : 'Start Listening'}
              </button>
            ) : <p className="field-note">Microphone recording is unavailable. Use HTTPS or localhost, or type a question.</p>}
          </div>
          <p className={`field-note voice-status${voice.error ? ' field-note--error' : ''}`} role="status">
            {voice.error || (voice.phase === 'permission' ? 'Waiting for microphone permission…'
              : listening ? 'Listening…' : voiceMessage)}
          </p>
          <div className="field question-field">
            <label htmlFor="image-question">Question or transcript</label>
            <textarea id="image-question" value={question} dir="auto" rows={3} maxLength={500}
              placeholder="What is written on the sign?"
              disabled={controlsBusy} onChange={event => setQuestion(event.target.value)} />
          </div>
          <button className="button button--ask card-submit" type="submit" disabled={!file || !question.trim() || controlsBusy}>
            {loading && uploadMessage.startsWith('Answering') && <span className="spinner" aria-hidden="true" />}
            Ask Question
          </button>
        </form>
      </section>

      <section className="card response-card" aria-labelledby="response-heading">
        <header className="card-heading">
          <span className="icon-tile" aria-hidden="true"><i className="glyph glyph--answer" /></span>
          <div>
            <h2 id="response-heading">AI response</h2>
            {hasResponse && <p>{answer ? 'Answer to your question' : 'Scene description'}</p>}
          </div>
        </header>
        <p role="status" className={`response-status${hasResponse ? ' response-status--success' : uploadMessage && !loading ? ' response-status--error' : ''}`}>
          {loading && <span className="spinner" aria-hidden="true" />}{uploadMessage}
        </p>
        {answerSource && <p className="field-note memory-source">Stored frame <time dateTime={answerSource}>
          {new Date(answerSource).toLocaleString()}</time></p>}
        {answer && <p className="response-text" dir="auto" lang={answerLanguage}>{answer}</p>}
        {uncertainty && <p className="response-text" dir="auto">{uncertainty}</p>}
        {description && <p className="response-text" dir="auto">{description}</p>}
        {!hasResponse && !uploadMessage && <p className="empty-state">Your image descriptions and answers will appear here.</p>}
        {!speech && <p className="field-note">Speech playback is unavailable in this browser.</p>}
        {hasResponse && speech && (
          <div className="speech-controls">
            <label>Speaking rate {speechRate.toFixed(1)}
              <input type="range" min="0.5" max="1.3" step="0.1" value={speechRate}
                onChange={event => setSpeechRate(Number(event.target.value))} />
            </label>
            <button className="button button--primary" type="button" onClick={() => speak()}
              disabled={speaking || voice.phase !== 'idle'}>{answer ? 'Speak Answer' : 'Speak Description'}</button>
            <button className="button button--quiet" type="button" onClick={() => {
              stopSpeech();
              setSpeechMessage('Playback stopped.');
            }} disabled={!speaking}>Stop</button>
            <button className="button button--quiet" type="button" onClick={() => speak()}
              disabled={!hasSpoken || voice.phase !== 'idle'}>Replay</button>
          </div>
        )}
        <p className="field-note speech-status" role="status">{speechMessage}</p>
      </section>
      {memorySession && <MemoryPanel apiUrl={apiUrl} session={memorySession} revision={memoryRevision}
        question={question} busy={controlsBusy} onAsk={askHistory} />}
    </div>
  );
}
