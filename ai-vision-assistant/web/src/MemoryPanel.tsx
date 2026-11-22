import { useEffect, useRef, useState } from 'react';

type Frame = {
  id: number;
  observed_at: string;
  scene_description: string | null;
  ocr: { text: string }[];
  objects_detected: { label: string }[];
};

type PastAnswer = {
  id: number;
  asked_at: string;
  question: string;
  answer: string;
  language: string;
};

export type MemoryQuery = { question: string; since?: string; until?: string };

export function getMemorySession() {
  const key = 'vision.memory.session';
  const saved = sessionStorage.getItem(key);
  if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem(key, token);
  return token;
}

export function memoryHeaders(session: string) {
  return { 'X-Memory-Session': session };
}

export function MemoryPanel({ apiUrl, session, revision, question, busy, onAsk }: {
  apiUrl: string;
  session: string;
  revision: number;
  question: string;
  busy: boolean;
  onAsk: (query: MemoryQuery) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  const [filters, setFilters] = useState('');
  const [frames, setFrames] = useState<Frame[]>([]);
  const [history, setHistory] = useState<PastAnswer[]>([]);
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<{ id: number; url: string } | null>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const headers = memoryHeaders(session);

  useEffect(() => {
    const controller = new AbortController();
    const options = { headers: memoryHeaders(session), signal: controller.signal };
    setStatus('Loading multimedia history…');
    Promise.all([
      fetch(apiUrl + '/memory/frames?' + filters, options),
      fetch(apiUrl + '/memory/answers', options),
    ]).then(async ([found, answers]) => {
      if (!found.ok || !answers.ok) throw new Error('Memory request failed');
      const [rows, saved] = await Promise.all([found.json(), answers.json()]);
      if (controller.signal.aborted) return;
      setFrames(rows);
      setHistory(saved);
      setStatus(rows.length ? '' : 'No stored frames match this search.');
    }).catch(() => {
      if (controller.signal.aborted) return;
      setFrames([]);
      setHistory([]);
      setStatus('Multimedia history could not be loaded. Check the database setup and try again.');
    });
    return () => controller.abort();
  }, [apiUrl, session, revision, filters]);

  useEffect(() => () => previewRequest.current?.abort(), []);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);

  function dates() {
    return { since: since ? new Date(since).toISOString() : undefined,
      until: until ? new Date(until).toISOString() : undefined };
  }

  async function openImage(frame: Frame) {
    previewRequest.current?.abort();
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreview(null);
    setStatus('Loading stored image…');
    try {
      const response = await fetch(apiUrl + '/memory/frames/' + frame.id + '/image',
        { headers, signal: controller.signal });
      if (!response.ok) throw new Error('Image unavailable');
      const image = await response.blob();
      if (controller.signal.aborted) return;
      setPreview({ id: frame.id, url: URL.createObjectURL(image) });
      setStatus('');
    } catch {
      if (!controller.signal.aborted) setStatus('The stored image could not be loaded.');
    }
  }

  return (
    <section className="card memory-card" aria-labelledby="memory-heading">
      <header className="card-heading">
        <span className="icon-tile" aria-hidden="true"><i className="glyph glyph--history" /></span>
        <h2 id="memory-heading">Multimedia memory</h2>
      </header>
      <form className="memory-form" onSubmit={event => {
        event.preventDefault();
        if (since && until && since > until) {
          setStatus('The start time must precede the end time.');
          return;
        }
        const range = dates();
        const params = new URLSearchParams({ q: query.trim() });
        if (range.since) params.set('since', range.since);
        if (range.until) params.set('until', range.until);
        setFilters(params.toString());
      }}>
        <div className="field">
          <label htmlFor="memory-query">Search terms or question about a stored image</label>
          <textarea id="memory-query" dir="auto" rows={2} maxLength={500}
            value={query} onChange={event => setQuery(event.target.value)} />
        </div>
        <div className="memory-dates">
          <div className="field"><label htmlFor="memory-since">From</label>
            <input id="memory-since" type="datetime-local" value={since} onChange={event => setSince(event.target.value)} /></div>
          <div className="field"><label htmlFor="memory-until">To</label>
            <input id="memory-until" type="datetime-local" value={until} onChange={event => setUntil(event.target.value)} /></div>
        </div>
        <div className="speech-controls">
          {question.trim() && <button className="button button--quiet" type="button"
            onClick={() => setQuery(question)}>Use workspace text</button>}
          <button className="button button--quiet" type="submit">Search stored frames</button>
          <button className="button button--primary" type="button" disabled={!query.trim() || busy}
            onClick={() => void onAsk({ question: query.trim(), ...dates() })}>Ask about history</button>
        </div>
      </form>
      <p className="field-note" role="status">{status}</p>
      {frames.length > 0 && <ul className="history-list">
        {frames.map(frame => <li key={frame.id}>
          <time dateTime={frame.observed_at}>{new Date(frame.observed_at).toLocaleString()}</time>
          <p dir="auto">{frame.scene_description || frame.ocr.map(item => item.text).join(' · ')
            || frame.objects_detected.map(item => item.label).join(', ')}</p>
          <button className="button button--quiet memory-image-button" type="button"
            onClick={() => void openImage(frame)}>Show stored image</button>
          {preview?.id === frame.id && <img className="memory-image" src={preview.url} alt="Stored frame" />}
        </li>)}
      </ul>}
      <h3>Past questions and answers</h3>
      {history.length === 0 ? <p className="field-note">No historical answers saved.</p> : <ul className="history-list">
        {history.map(item => <li key={item.id}>
          <time dateTime={item.asked_at}>{new Date(item.asked_at).toLocaleString()}</time>
          <p dir="auto"><strong>{item.question}</strong></p>
          <p dir="auto" lang={item.language}>{item.answer}</p>
        </li>)}
      </ul>}
    </section>
  );
}
