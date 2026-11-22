import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { SceneDescription } from './SceneDescription';

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

function Dashboard() {
  const [status, setStatus] = useState('Checking…');
  useEffect(() => {
    fetch(`${API_URL}/health`)
      .then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((data) => setStatus(data.status === 'ok' ? 'Connected' : 'Unexpected response'))
      .catch(() => setStatus('Offline — start the backend'));
  }, []);
  return <main><h1>AI Vision Assistant</h1><SceneDescription apiUrl={API_URL} /><Observations /><p>Development dashboard — initial setup</p><section><strong>Backend:</strong> {status}</section></main>;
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