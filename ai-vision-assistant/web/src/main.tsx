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
  return <main><h1>AI Vision Assistant</h1><p>Development dashboard — initial setup</p><section><strong>Backend:</strong> {status}</section><p>Live stream, frames and questions will be added later.</p></main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Dashboard /></React.StrictMode>);
