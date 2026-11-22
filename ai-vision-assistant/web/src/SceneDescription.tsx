import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

type FrameResponse = {
  status?: string;
  scene_status?: string;
  tts_text?: string | null;
  detail?: string;
};

export function SceneDescription({ apiUrl }: { apiUrl: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [description, setDescription] = useState('');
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

  function speak() {
    if (!speech || !description || request.current) return;
    stopSpeech();
    const next = new SpeechSynthesisUtterance(description);
    next.lang = 'en';
    utterance.current = next;
    setSpeaking(true);
    setSpeechMessage('Speaking description…');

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

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || request.current) return;

    stopSpeech();
    setHasSpoken(false);
    setDescription('');
    setSpeechMessage('');

    if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      setUploadMessage('Choose a nonempty JPEG or PNG up to 10 MiB.');
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setUploadMessage('Analyzing image…');

    const body = new FormData();
    body.append('file', file);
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
      if (result.status === 'processed' && text) {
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
            disabled={loading} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </p>
        <button type="submit" disabled={!file || loading}>Get Description</button>
      </form>
      <p role="status">{uploadMessage}</p>
      {description && <p>{description}</p>}
      {!speech && <p>Speech playback is unavailable in this browser.</p>}
      {description && speech && (
        <div>
          <button type="button" onClick={speak} disabled={speaking}>Speak Description</button>{' '}
          <button type="button" onClick={() => {
            stopSpeech();
            setSpeechMessage('Playback stopped.');
          }} disabled={!speaking}>Stop</button>{' '}
          <button type="button" onClick={speak} disabled={!hasSpoken}>Replay</button>
        </div>
      )}
      <p role="status">{speechMessage}</p>
    </section>
  );
}
