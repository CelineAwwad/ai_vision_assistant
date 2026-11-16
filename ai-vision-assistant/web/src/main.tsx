import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

function Dashboard() {
  const [status, setStatus] = useState('Checking…');
  useEffect(() => {
    fetch(`${API_URL}/health`)
      .then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((data) => setStatus(data.status === 'ok' ? 'Connected' : 'Unexpected response'))
      .catch(() => setStatus('Offline — start the backend'));
  }, []);

return (
  <div className="dashboard-layout">
    <aside className="sidebar">
      <h2>AI Vision</h2>
      <p>Assistant Dashboard</p>

      <nav aria-label="Dashboard sections">
        <a href="#overview">Overview</a>
        <a href="#observations">Observations</a>
        <a href="#frames">Frames</a>
        <a href="#search">AI Search</a>
      </nav>
    </aside>

    <main className="dashboard-main">
      <header id="overview">
        <h1>AI Vision Assistant</h1>
        <p>Monitor visual observations and search detected objects.</p>
        <p><strong>Backend:</strong> {status}</p>
      </header>
<div id="camera">
  <CameraView />
</div>
      <div id="observations">
        <Observations />
      </div>

      <div id="frames">
        <Frames />
      </div>

      <div id="search">
        <SemanticSearch />
      </div>
    </main>
  </div>
);
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Dashboard /></React.StrictMode>);
function Observations() {
  const [observations, setObservations] = React.useState<
    { id: number; description: string; observed_at: string }[]
  >([]);

  React.useEffect(() => {
    fetch("http://127.0.0.1:8000/observations")
      .then((response) => response.json())
      .then((data) => setObservations(data))
      .catch((error) => console.error("Failed to load observations:", error));
  }, []);

  return (
    <section>
      <h2>Recent Observations</h2>

      {observations.length === 0 ? (
        <p>No observations found.</p>
      ) : (
        <ul>
          {observations.map((observation) => (
            <li key={observation.id}>
              <strong>{observation.description}</strong>
              <br />
              <small>{new Date(observation.observed_at).toLocaleString()}</small>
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
    <section>
      <h2>Recent Frames</h2>

      {error && <p>{error}</p>}

      {!error && frames.length === 0 && (
        <p>No frames found.</p>
      )}

      <ul>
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
    <section>
      <h2>Semantic Search</h2>

      <form onSubmit={(event) => {
        event.preventDefault();
        handleSearch();
      }}>
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="e.g. person standing"
        />
        <button type="submit" disabled={loading}>
          {loading ? "Searching..." : "Search"}
        </button>
      </form>

      {error && <p>{error}</p>}

      <ul>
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
    <section>
      <h2>Search by Object</h2>

      <form onSubmit={(event) => {
        event.preventDefault();
        handleSearch();
      }}>
        <input
          type="text"
          value={objectName}
          onChange={(event) => setObjectName(event.target.value)}
          placeholder="e.g. person"
        />
        <button type="submit" disabled={loading}>
          {loading ? "Searching..." : "Search"}
        </button>
      </form>

      {error && <p>{error}</p>}

      <ul>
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


function CameraView() {
  return (
    <section>
      <h2>Camera View</h2>

      <div className="camera-placeholder">
        <p>Camera stream not connected yet</p>
        <small>Live camera integration coming later</small>
      </div>
    </section>
  );
}
