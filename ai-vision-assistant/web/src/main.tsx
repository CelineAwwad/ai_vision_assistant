import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { SceneDescription } from './SceneDescription';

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
            <a href="#observations">Observations</a>
            <a href="#frames">Frames</a>
            <a href="#search">Search</a>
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
        <SceneDescription apiUrl={API_URL} />
        <Observations />
        <Frames />
        <SemanticSearch />
        <ObjectSearch />
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Dashboard /></React.StrictMode>);

function Observations() {
  const [observations, setObservations] = React.useState<
    { id: number; description: string; observed_at: string }[]
  >([]);

  React.useEffect(() => {
    fetch(`${API_URL}/observations`)
      .then((response) => response.json())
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

  const [frames, setFrames] = useState<Frame[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`${API_URL}/frames`)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
      })
      .then((data: Frame[]) => setFrames(data))
      .catch(() => setError("Failed to load frames"));
  }, []);

  return (
    <section className="card history" id="frames">
      <h2>Recent Frames</h2>

      {error && <p>{error}</p>}

      {!error && frames.length === 0 && (
        <p>No frames found.</p>
      )}

      <ul className="history-list">
        {frames.map((frame) => (
          <li key={frame.id}>
            <strong>{frame.filename}</strong>
            <p>
              Uploaded: {new Date(frame.uploaded_at).toLocaleString()}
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

function SemanticSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<
    { id: number; filename: string; similarity: number }[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSearch() {
    if (!query.trim()) return;

    setLoading(true);
    setError("");
    setResults([]);

    try {
      const response = await fetch(
        `${API_URL}/frames/semantic-search?query=${encodeURIComponent(query)}`
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      setResults(data);
    } catch {
      setError("Semantic search failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card history" id="search">
      <h2>Semantic Search</h2>

      <form className="memory-form" onSubmit={(event) => {
        event.preventDefault();
        handleSearch();
      }}>
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Semantic search query"
          placeholder="e.g. person standing"
        />
        <button type="submit" disabled={loading}>
          {loading ? "Searching..." : "Search"}
        </button>
      </form>

      {error && <p>{error}</p>}

      <ul className="history-list">
        {results.map((frame) => (
          <li key={frame.id}>
            <strong>{frame.filename}</strong>
            <p>Similarity: {(frame.similarity * 100).toFixed(1)}%</p>
          </li>
        ))}
      </ul>
    </section>
  );
}


function ObjectSearch() {
  const [objectName, setObjectName] = useState("");
  const [results, setResults] = useState<
    { id: number; filename: string; uploaded_at: string }[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSearch() {
    if (!objectName.trim()) return;

    setLoading(true);
    setError("");
    setResults([]);

    try {
      const response = await fetch(
        `${API_URL}/frames/search?object_name=${encodeURIComponent(objectName.trim())}`
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      setResults(data);
    } catch {
      setError("Object search failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card history" id="object-search">
      <h2>Search by Object</h2>

      <form className="memory-form" onSubmit={(event) => {
        event.preventDefault();
        handleSearch();
      }}>
        <input
          type="text"
          value={objectName}
          onChange={(event) => setObjectName(event.target.value)}
          aria-label="Object label"
          placeholder="e.g. person"
        />
        <button type="submit" disabled={loading}>
          {loading ? "Searching..." : "Search"}
        </button>
      </form>

      {error && <p>{error}</p>}

      <ul className="history-list">
        {results.map((frame) => (
          <li key={frame.id}>
            <strong>{frame.filename}</strong>
            <p>Frame ID: {frame.id}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
