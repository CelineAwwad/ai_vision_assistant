import { useEffect, useRef, useState } from 'react';
import { getMemorySession, memoryHeaders } from './MemoryPanel';
import { useMicrophone } from './useMicrophone';

type Camera = { abort: AbortController; token: string; peer?: RTCPeerConnection; stream?: MediaStream; id?: string };
type Room = { id: string; view_code: string };
type RoomStatus = { camera: boolean; sampling: boolean; analysis: string };
type Answer = { status?: string; answer?: string; tts_text?: string; source?: { observed_at: string };
  quality?: { reasons?: string[] }; scene_error?: { type: string }; scene_status?: string };

async function json<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'The server could not complete the request.');
  return data as T;
}

export function CameraPublisher({ apiUrl }: { apiUrl: string }) {
  const camera = useRef<Camera | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const pending = useRef<AbortController | null>(null);
  const sessionToken = useRef('');
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sampling, setSampling] = useState(true);
  const [status, setStatus] = useState('');
  const [analysis, setAnalysis] = useState('');
  const [notice, setNotice] = useState('');
  const [language, setLanguage] = useState<'en' | 'ar'>('en');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Answer>();
  const [retryAudio, setRetryAudio] = useState<Blob>();
  const [answerLanguage, setAnswerLanguage] = useState<'en' | 'ar'>('en');
  const mic = useMicrophone(transcribe);
  const able = window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function'
    && typeof RTCPeerConnection === 'function';
  const supportsSpeech = typeof window.SpeechSynthesisUtterance === 'function' && Boolean(window.speechSynthesis);

  function stopAudio() {
    if (!utterance.current) return;
    utterance.current = null;
    window.speechSynthesis.cancel();
  }

  function close(message?: string) {
    const active = camera.current;
    camera.current = null;
    if (active) {
      active.abort.abort();
      active.peer?.close();
      active.stream?.getTracks().forEach(track => track.stop());
      if (active.id) {
        void fetch(apiUrl + '/live/' + active.id, {
          method: 'DELETE', headers: memoryHeaders(active.token), keepalive: true,
        }).catch(() => {});
      }
    }
    if (video.current) video.current.srcObject = null;
    if (message !== undefined) {
      setRoom(null);
      setStarting(false);
      setAnalysis('');
      setStatus(message);
    }
  }

  useEffect(() => {
    try {
      const token = new URLSearchParams(window.location.hash.slice(1)).get('session');
      if (token && /^[a-f0-9]{64}$/.test(token)) {
        sessionStorage.setItem('vision.memory.session', token);
      }
      if (window.location.hash) history.replaceState(null, '', location.pathname + location.search);
      sessionToken.current = getMemorySession();
    } catch {
      if (window.location.hash) history.replaceState(null, '', location.pathname + location.search);
      setNotice('Browser session storage is unavailable.');
    }
    const leave = () => {
      pending.current?.abort();
      mic.cancel();
      setRetryAudio(undefined);
      stopAudio();
      close('Camera and microphone stopped.');
    };
    const visibility = () => { if (document.hidden) leave(); };
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', visibility);
      pending.current?.abort();
      stopAudio();
      close();
    };
  }, [apiUrl]);

  useEffect(() => {
    if (!room) return;
    const controller = new AbortController();
    async function poll() {
      const active = camera.current;
      if (!active || active.id !== room?.id) return;
      try {
        const state = await json<RoomStatus>(await fetch(apiUrl + '/live/' + active.id,
          { headers: memoryHeaders(active.token), signal: controller.signal }));
        if (controller.signal.aborted || camera.current !== active) return;
        setSampling(state.sampling);
        setAnalysis(state.analysis);
      } catch {
        if (!controller.signal.aborted && camera.current === active) close('Camera disconnected. Start again to reconnect.');
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 3500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [apiUrl, room]);

  async function start() {
    if (camera.current || !able || !sessionToken.current) return;
    const active: Camera = { abort: new AbortController(), token: sessionToken.current };
    camera.current = active;
    setStarting(true);
    setNotice('');
    setStatus('Requesting camera access…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, frameRate: { ideal: 15 } },
        audio: false,
      });
      if (camera.current !== active) { stream.getTracks().forEach(track => track.stop()); return; }
      active.stream = stream;
      if (video.current) {
        video.current.srcObject = stream;
        void video.current.play().catch(() => {});
      }
      const peer = active.peer = new RTCPeerConnection({ iceServers: [] });
      for (const track of stream.getVideoTracks()) {
        track.onended = () => { if (camera.current === active) close('Camera stopped. Start again to reconnect.'); };
        peer.addTrack(track, stream);
      }
      peer.onconnectionstatechange = () => {
        if (camera.current !== active) return;
        if (peer.connectionState === 'connected') setStatus('Live camera connected.');
        if (['disconnected', 'failed', 'closed'].includes(peer.connectionState)) {
          close('Camera disconnected. Check Wi-Fi and start again.');
        }
      };
      setStatus('Connecting to FastAPI…');
      await peer.setLocalDescription(await peer.createOffer());
      for (let i = 0; i < 80 && peer.iceGatheringState !== 'complete' && !active.abort.signal.aborted; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (camera.current !== active) return;
      if (!peer.localDescription || peer.iceGatheringState !== 'complete') throw new Error('No WebRTC network route. Check Wi-Fi.');
      const headers = { ...memoryHeaders(active.token), 'Content-Type': 'application/json' };
      const session = await json<Room>(await fetch(apiUrl + '/live/sessions', { method: 'POST', headers, signal: active.abort.signal }));
      active.id = session.id;
      if (camera.current !== active) {
        void fetch(apiUrl + '/live/' + session.id, { method: 'DELETE', headers, keepalive: true }).catch(() => {});
        return;
      }
      const remote = await json<RTCSessionDescriptionInit>(await fetch(apiUrl + '/live/' + session.id + '/publish', {
        method: 'POST', headers, signal: active.abort.signal, body: JSON.stringify(peer.localDescription),
      }));
      await peer.setRemoteDescription(remote);
      if (camera.current === active) setRoom(session);
    } catch (error) {
      if (camera.current !== active) return;
      close('');
      setNotice(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Camera access was denied. Allow it in Safari website settings and try again.'
        : error instanceof Error ? error.message : 'Could not start the camera.');
    } finally {
      if (camera.current === active) setStarting(false);
    }
  }

  async function work(action: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setNotice('');
    try { await action(controller.signal); }
    catch (error) {
      if (!controller.signal.aborted) {
        setStatus('');
        setNotice(error instanceof Error ? error.message : 'Request failed.');
      }
    }
    finally {
      if (pending.current === controller) pending.current = null;
      setBusy(false);
    }
  }

  async function setAnalysisEnabled(enabled: boolean, signal?: AbortSignal) {
    const active = camera.current;
    if (!active?.id) return;
    await json(await fetch(apiUrl + '/live/' + active.id + '/sampling', {
      method: 'POST', signal, headers: { ...memoryHeaders(active.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    }));
    if (camera.current === active && !signal?.aborted) setSampling(enabled);
  }

  async function transcribe(blob: Blob) {
    await work(async signal => {
      setRetryAudio(blob);
      setStatus('Transcribing…');
      const body = new FormData();
      body.append('file', blob, 'question.' + (blob.type.startsWith('audio/mp4') ? 'm4a' : 'webm'));
      body.append('language', language);
      const data = await json<{ text: string }>(await fetch(apiUrl + '/transcribe', { method: 'POST', body, signal }));
      if (signal.aborted) return;
      setRetryAudio(undefined);
      const transcript = data.text?.trim() || '';
      setQuestion(transcript);
      setStatus(transcript ? 'Review and edit the transcript before asking.' : 'No speech recognized. Repeat it or type a question.');
    });
  }

  async function ask(previous: boolean) {
    const text = question.trim();
    const id = camera.current?.id;
    if (!text || (!previous && !id) || !sessionToken.current) return;
    await work(async signal => {
      setAnswer(undefined);
      stopAudio();
      setStatus(previous ? 'Searching stored frames…' : 'Examining the current camera view…');
      if (id && sampling) await setAnalysisEnabled(false, signal);
      const data = await json<Answer>(await fetch(apiUrl + (previous ? '/memory/ask' : '/live/' + id + '/question'), {
        method: 'POST', signal, headers: { ...memoryHeaders(sessionToken.current), 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text, language }),
      }));
      if (signal.aborted) return;
      if (!data.answer) {
        if (data.quality?.reasons?.length) throw new Error('Frame skipped: ' + data.quality.reasons.join(', '));
        if (data.scene_error?.type?.includes('Timeout')) throw new Error('Qwen timed out. Try again.');
        if (data.scene_status === 'disabled') throw new Error('Qwen is disabled on the backend.');
        throw new Error('No usable answer was generated.');
      }
      setAnswer(data);
      setAnswerLanguage(language);
      setStatus(data.status === 'not_found' ? 'No matching stored frame.' : 'Answer ready.');
    });
  }

  function speak() {
    if (!answer?.tts_text || !supportsSpeech) return;
    stopAudio();
    const next = new SpeechSynthesisUtterance(answer.tts_text);
    next.lang = answerLanguage;
    utterance.current = next;
    next.onend = () => { if (utterance.current === next) utterance.current = null; };
    next.onerror = () => {
      if (utterance.current !== next) return;
      utterance.current = null;
      setNotice('Speech playback is unavailable. You can read the answer below.');
    };
    window.speechSynthesis.speak(next);
  }

  const recording = mic.phase !== 'idle';

  return <main className="dashboard publisher">
    <header className="card-heading publisher-heading"><h1>AI Vision Assistant</h1><a href="/">Dashboard</a></header>
    <section className="card publisher-card" aria-labelledby="publisher-title">
      <h2 id="publisher-title">Live camera</h2>
      <video ref={video} className="live-video" aria-label="Your camera preview" autoPlay muted playsInline hidden={!starting && !room} />
      {!able && <p className="field-note">Open this page over trusted HTTPS in a browser with camera and WebRTC support.</p>}
      <div className="speech-controls">
        {starting || room ? <button className="button button--quiet" onClick={() => close('Camera stopped.')}>Stop camera</button>
          : <button className="button button--primary" disabled={!able || busy || recording} onClick={() => void start()}>Start camera</button>}
        {room && <button className="button button--quiet" disabled={busy || recording}
          onClick={() => void work(signal => setAnalysisEnabled(!sampling, signal))}>
          {sampling ? 'Pause automatic analysis' : 'Resume automatic analysis'}
        </button>}
      </div>
      {room && <div className="field">
        <label htmlFor="publisher-code">Dashboard pairing code</label>
        <input id="publisher-code" className="publisher-code" readOnly value={room.view_code} onFocus={event => event.target.select()} />
        <button className="button button--quiet" onClick={() => {
          if (!navigator.clipboard?.writeText) {
            setNotice('Select and copy the pairing code manually.');
            return;
          }
          void navigator.clipboard.writeText(room.view_code).then(() => setStatus('Pairing code copied.'))
            .catch(() => setNotice('Select and copy the pairing code manually.'));
        }}>Copy pairing code</button>
        <p className="field-note">{analysis}</p>
      </div>}
    </section>
    <section className="card publisher-card" aria-labelledby="publisher-voice">
      <h2 id="publisher-voice">Ask a question</h2>
      <div className="field">
        <label htmlFor="publisher-language">Language</label>
        <select id="publisher-language" disabled={busy || recording} value={language}
          onChange={event => setLanguage(event.target.value === 'ar' ? 'ar' : 'en')}>
          <option value="en">English</option><option value="ar">Arabic</option>
        </select>
      </div>
      {!mic.supported && <p className="field-note">Microphone recording is unavailable. You can type a question.</p>}
      {mic.supported && <button className="button button--mic"
        disabled={starting || busy || (recording && mic.phase !== 'recording')}
        onClick={() => {
          if (mic.phase === 'recording') { mic.stop(); return; }
          stopAudio();
          setQuestion('');
          setRetryAudio(undefined);
          setNotice('');
          setStatus('Requesting microphone access…');
          // Keep the permission request in the tap handler. Pausing does not wait for current inference.
          if (sampling) void setAnalysisEnabled(false).catch(() => {});
          void mic.start();
        }}>{mic.phase === 'recording' ? 'Stop recording' : 'Record question'}</button>}
      {retryAudio && !busy && !recording && (
        <button className="button button--quiet" onClick={() => void transcribe(retryAudio)}>Retry transcription</button>
      )}
      <p className="field-note" role="status">{mic.error || (mic.phase === 'recording' ? 'Listening…' : status)}</p>
      {notice && <p className="field-note field-note--error" role="alert">{notice}</p>}
      <div className="field">
        <label htmlFor="publisher-question">Question or transcript</label>
        <textarea id="publisher-question" dir="auto" rows={3} maxLength={500} value={question}
          disabled={busy || recording} onChange={event => setQuestion(event.target.value)} />
      </div>
      <div className="speech-controls">
        <button className="button button--primary" disabled={!room || busy || recording || !question.trim()}
          onClick={() => void ask(false)}>Ask about current scene</button>
        <button className="button button--quiet" disabled={busy || recording || !question.trim()}
          onClick={() => void ask(true)}>Ask about history</button>
      </div>
      {answer?.answer && <p className="response-text" dir="auto" lang={answerLanguage}>{answer.answer}</p>}
      {answer?.source && <p className="field-note">Stored frame from {new Date(answer.source.observed_at).toLocaleString()}</p>}
      {answer?.tts_text && supportsSpeech && <div className="speech-controls">
        <button className="button button--primary" disabled={recording} onClick={speak}>Speak answer</button>
        <button className="button button--quiet" onClick={stopAudio}>Stop speaking</button>
      </div>}
    </section>
  </main>;
}
