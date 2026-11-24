import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { LiveCamera } from './LiveCamera';

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

function Dashboard() {
  const [status, setStatus] = useState('Checking…');
  useEffect(() => {
    const controller = new AbortController();
    let nextCheck: number | undefined;
    async function checkBackend() {
      try {
        const response = await fetch(`${API_URL}/health`, { signal: controller.signal });
        if (!response.ok) throw new Error('Health check failed');
        const data = await response.json();
        if (!controller.signal.aborted) setStatus(data.status === 'ok' ? 'Connected' : 'Unexpected response');
      } catch {
        if (!controller.signal.aborted) setStatus('Offline — start the backend');
      } finally {
        if (!controller.signal.aborted) nextCheck = window.setTimeout(checkBackend, 15_000);
      }
    }
    void checkBackend();
    return () => {
      controller.abort();
      window.clearTimeout(nextCheck);
    };
  }, []);

  const connection = status === 'Connected' ? 'online' : status === 'Checking…' ? 'checking' : 'offline';

  return (
    <>
      <a className="skip-link" href="#workspace">Skip to workspace</a>
      <header className="topbar">
        <div className="topbar__inner">
          <nav className="navigation" aria-label="Dashboard">
            <a className="navigation__workspace" href="#workspace">
              <span className="brand-mark" aria-hidden="true"><i /></span>
              Workspace
            </a>
            <a href="#live-camera">Live camera</a>
            <a href="#observations">Observations</a>
            <a href="#frames">Frames</a>
            <a href="#questions">Questions</a>
          </nav>
          <p className={`connection connection--${connection}`} role="status">
            <span aria-hidden="true" /> <strong>Backend</strong> {status}
          </p>
        </div>
      </header>
      <main id="workspace" className="dashboard">
        <header className="hero">
          <div className="hero__copy">
            <h1>AI Vision Assistant</h1>
            <p>Watch your live camera and revisit saved observations, frames, and answers.</p>
          </div>
          <div className="hero-art" aria-hidden="true">
            <span className="hero-art__orbit hero-art__orbit--outer" />
            <span className="hero-art__orbit hero-art__orbit--inner" />
            <span className="hero-art__dot" />
            <div className="hero-art__tile"><span className="hero-art__focus"><i /></span></div>
          </div>
        </header>
        <LiveCamera apiUrl={API_URL} />
        <div className="dashboard-pair"><Observations /><Frames /></div>
        <Questions />
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Dashboard /></React.StrictMode>);

function useHistory<T>(path: string) {
  const [items, setItems] = useState<T[]>([]);
  const [limit, setLimit] = useState(5);
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    async function load() {
      try {
        const response = await fetch(API_URL + path, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error();
        if (!controller.signal.aborted) { setItems(rows); setStatus('ready'); }
      } catch {
        if (!controller.signal.aborted) setStatus('error');
      }
    }
    void load();
    return () => controller.abort();
  }, [path, version]);
  return { rows: items.slice(0, limit), status, more: items.length > limit,
    expand: () => setLimit(value => value + 5), refresh: () => setVersion(value => value + 1) };
}

function HistoryControls({ status, more, expand, refresh }: ReturnType<typeof useHistory>) {
  return <div className="history-controls">
    <button type="button" disabled={status === 'loading'} onClick={refresh}>Refresh</button>
    {more && <button type="button" onClick={expand}>Show more</button>}
    <span role="status">{status === 'loading' ? 'Loading…' : status === 'error' ? 'Could not load records. Try refreshing.' : ''}</span>
  </div>;
}

function Observations() {
  const history = useHistory<{ id: number; description: string; observed_at: string }>('/observations');
  const observations = history.rows;
  return (
    <section className="card history" id="observations" aria-labelledby="observations-heading">
      <header className="card-heading">
        <span className="icon-tile" aria-hidden="true"><i className="glyph glyph--history" /></span>
        <h2 id="observations-heading">Recent Observations</h2>
      </header>
      <HistoryControls {...history} />
      {history.status === "ready" && observations.length === 0 ? (
        <p className="empty-state">No observations found.</p>
      ) : (
        <ul className="history-list">
          {observations.map((observation) => (
            <li key={observation.id}>
              <time dateTime={observation.observed_at}>{new Date(observation.observed_at).toLocaleString()}</time>
              <p dir="auto">{observation.description}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Frames() {
  type Frame = {
    id: number;
    filename: string;
    uploaded_at: string;
    objects_detected: {
      label: string;
      confidence: number;
    }[];
  };

  const history = useHistory<Frame>('/frames');
  const frames = history.rows;
  return (
    <section className="card history" id="frames">
      <h2>Recent frame timeline</h2>

      <HistoryControls {...history} />

      {history.status === "ready" && frames.length === 0 && (
        <p>No frames found.</p>
      )}

      <ul className="history-list">
        {frames.map((frame) => (
          <li key={frame.id}>
            <strong>{frame.filename}</strong>
            <p>
              <time dateTime={frame.uploaded_at}>{new Date(frame.uploaded_at).toLocaleString()}</time>
            </p>
            <p>
              Detected objects:{" "}
              {frame.objects_detected?.length
                ? frame.objects_detected
                    .map((object) => object.label)
                    .join(", ")
                : "None"}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Questions() {
  const history = useHistory<{ id: number; asked_at: string; question: string; answer: string; language: string }>('/questions');
  return <section className="card history" id="questions">
    <h2>Past questions and answers</h2>
    <HistoryControls {...history} />
    {history.status === 'ready' && history.rows.length === 0 && <p className="empty-state">Questions answered in a live phone session will appear here.</p>}
    <ol className="history-list">
      {history.rows.map(row => <li key={row.id}>
        <time dateTime={row.asked_at}>{new Date(row.asked_at).toLocaleString()}</time>
        <h3 dir="auto" lang={row.language}>{row.question}</h3>
        <p dir="auto" lang={row.language}>{row.answer}</p>
      </li>)}
    </ol>
  </section>;
}
