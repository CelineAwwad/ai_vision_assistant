import React, { useEffect, useRef, useState } from 'react';
import { LiveFrames } from './LiveFrames';

export function LiveCamera({ apiUrl }: { apiUrl: string }) {
  const [code, setCode] = useState('');
  const [discovered, setDiscovered] = useState('');
  const [multiple, setMultiple] = useState(false);
  const [watching, setWatching] = useState('');
  const [status, setStatus] = useState('');
  const image = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const base = new URL(apiUrl, window.location.origin);
    if (watching || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) return;
    const controller = new AbortController();
    let timer: number;
    async function discover() {
      try {
        const response = await fetch(apiUrl.replace(/\/$/, '') + '/live/discovery', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const camera = await response.json();
        if (!controller.signal.aborted) {
          setDiscovered(typeof camera.code === 'string' ? camera.code : '');
          setMultiple(camera.count > 1);
        }
      } catch {
        if (!controller.signal.aborted) { setDiscovered(''); setMultiple(false); }
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(discover, 3000);
      }
    }
    void discover();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [apiUrl, watching]);

  useEffect(() => {
    if (!watching || !image.current) return;
    const preview = image.current;
    const url = new URL(apiUrl, window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = url.pathname.replace(/\/$/, '') + '/live/watch/' + watching;
    const socket = new WebSocket(url);
    let currentFrame = '';
    let active = true;
    function end(reason: string) {
      if (!active) return;
      active = false;
      setStatus(reason);
      setWatching('');
      socket.close();
    }
    preview.onload = () => {
      if (active && socket.readyState === WebSocket.OPEN) {
        setStatus('Live');
        socket.send('next');
      }
    };
    preview.onerror = () => end('Could not display the camera frame.');
    socket.onopen = () => { if (active) socket.send('next'); };
    socket.onmessage = event => {
      if (!active) return;
      if (!(event.data instanceof Blob)) { end('Unexpected camera response.'); return; }
      if (currentFrame) URL.revokeObjectURL(currentFrame);
      currentFrame = URL.createObjectURL(new Blob([event.data], { type: 'image/jpeg' }));
      preview.src = currentFrame;
    };
    socket.onerror = () => end('Connection failed. Check the backend address.');
    socket.onclose = event => end(event.code === 1008 ? 'Unknown or expired pairing code.' : 'Live camera disconnected.');
    return () => {
      active = false;
      preview.onload = null;
      preview.onerror = null;
      preview.removeAttribute('src');
      if (currentFrame) URL.revokeObjectURL(currentFrame);
      socket.close();
    };
  }, [watching, apiUrl]);

  return <section className="card history" id="live-camera" aria-labelledby="live-heading">
    <h2 id="live-heading">Live camera</h2>
    {watching ? <>
      <img ref={image} alt="Live view from the paired phone" style={{ display: 'block', width: '100%', maxHeight: '60vh', objectFit: 'contain' }} />
      <button type="button" onClick={() => { setWatching(''); setStatus('Viewer disconnected.'); }}>Disconnect viewer</button>
    </> : <form className="memory-form" onSubmit={event => {
      event.preventDefault();
      setStatus('Connecting…');
      setWatching((code || discovered).trim().toUpperCase());
      setDiscovered('');
    }}>
      <label htmlFor="camera-code">{code || !discovered ? (multiple ? 'Multiple cameras online. Enter the code from your phone.' : 'Pairing code from the phone’s Live tab') : 'Camera found on this computer'}</label>
      <input id="camera-code" required pattern="[0-9A-Fa-f]{10}" maxLength={10} autoComplete="off" spellCheck={false}
        value={code || discovered} onChange={event => setCode(event.target.value.trim())} />
      <button type="submit">Watch live</button>
    </form>}
    <p role="status">{status}</p>
    <LiveFrames apiUrl={apiUrl} />
  </section>;
}
