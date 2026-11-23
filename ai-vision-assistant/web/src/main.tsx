import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { SceneDescription } from './SceneDescription';
import { LiveCamera } from './LiveCamera';
import { CameraPublisher } from './CameraPublisher';

const API_URL = import.meta.env.VITE_API_URL
  || (window.location.protocol === 'https:' ? '/api' : 'http://127.0.0.1:8000');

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
            <a href="#observations">Observations</a>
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
            <p>Explore an image, ask questions by typing or speaking, and listen to the answers.</p>
          </div>
          <div className="hero-art" aria-hidden="true">
            <span className="hero-art__orbit hero-art__orbit--outer" />
            <span className="hero-art__orbit hero-art__orbit--inner" />
            <span className="hero-art__dot" />
            <div className="hero-art__tile"><span className="hero-art__focus"><i /></span></div>
          </div>
        </header>
        <LiveCamera apiUrl={API_URL} />
        <SceneDescription apiUrl={API_URL} />
        <Observations />
      </main>
    </>
  );
}

const publisherPage = window.location.pathname.replace(/\/$/, '') === '/live-camera';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {publisherPage ? <CameraPublisher apiUrl={API_URL} /> : <Dashboard />}
  </React.StrictMode>,
);

function Observations() {
  const [observations, setObservations] = React.useState<
    { id: number; description: string; observed_at: string }[]
  >([]);

  React.useEffect(() => {
    fetch(API_URL + '/observations')
      .then(response => response.ok ? response.json() : [])
      .then((data) => setObservations(data))
      .catch((error) => console.error("Failed to load observations:", error));
  }, []);

  return (
    <section className="card history" id="observations" aria-labelledby="observations-heading">
      <header className="card-heading">
        <span className="icon-tile" aria-hidden="true"><i className="glyph glyph--history" /></span>
        <h2 id="observations-heading">Recent Observations</h2>
      </header>
      {observations.length === 0 ? (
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
