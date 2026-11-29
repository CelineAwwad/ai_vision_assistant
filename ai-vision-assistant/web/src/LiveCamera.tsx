import { useEffect, useRef, useState } from 'react';

export function LiveCamera({ apiUrl }: { apiUrl: string }) {
  const [enabled, setEnabled] = useState(false);
  const [code, setCode] = useState('');
  const [viewing, setViewing] = useState(false);
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState('');
  const frames = useRef<{ socket: WebSocket; image: string } | null>(null);

  function releaseFrames() {
    const active = frames.current;
    frames.current = null;
    if (!active) return;
    active.socket.close();
    if (active.image) URL.revokeObjectURL(active.image);
  }

  function disconnect(message: string) {
    releaseFrames();
    setPreview('');
    setViewing(false);
    setStatus(message);
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch(apiUrl + '/live/status', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(result => { if (!controller.signal.aborted) setEnabled(Boolean(result?.enabled)); })
      .catch(() => {});
    return () => {
      controller.abort();
      releaseFrames();
    };
  }, [apiUrl]);

  function connect() {
    if (frames.current) return;
    const pair = code.trim().match(/^([a-f0-9]{32})\.([a-f0-9]{64})\.ws$/);
    if (!pair) { setStatus('Paste the pairing code shown on the phone.'); return; }
    const endpoint = new URL(apiUrl + '/live/' + pair[1] + '/watch-jpeg', window.location.href);
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(endpoint);
    const active = { socket, image: '' };
    frames.current = active;
    setViewing(true);
    setStatus('Waiting for the phone camera…');
    socket.onopen = () => { socket.send(pair[2]); socket.send('next'); };
    socket.onmessage = event => {
      if (frames.current !== active) return;
      if (typeof event.data === 'string') {
        if (active.image) URL.revokeObjectURL(active.image);
        active.image = '';
        setPreview('');
        setStatus('Camera blocked because face privacy processing is unavailable.');
        socket.send('next');
        return;
      }
      if (!(event.data instanceof Blob)) return;
      if (active.image) URL.revokeObjectURL(active.image);
      active.image = URL.createObjectURL(event.data);
      setPreview(active.image);
      setStatus('Live camera connected.');
    };
    socket.onclose = socket.onerror = () => {
      if (frames.current === active) disconnect('Camera disconnected. Check the phone and reconnect.');
    };
  }

  if (!enabled) return null;
  return <section className="card live-card" aria-labelledby="live-heading">
    <header className="card-heading"><h2 id="live-heading">Live mobile camera</h2></header>
    <form className="live-pairing" onSubmit={event => { event.preventDefault(); connect(); }}>
      <div className="field">
        <label htmlFor="live-pairing">Phone pairing code</label>
        <input id="live-pairing" value={code} maxLength={100} spellCheck={false} autoComplete="off"
          disabled={viewing} onChange={event => setCode(event.target.value)} />
      </div>
      <button type="submit" className="button button--primary" disabled={!code.trim() || viewing}>Connect camera</button>
      {viewing && <button type="button" className="button button--quiet"
        onClick={() => disconnect('Disconnected.')}>Disconnect</button>}
    </form>
    {preview && <img src={preview} className="live-video" alt="Live mobile camera"
      onLoad={() => {
        const socket = frames.current?.socket;
        if (socket?.readyState === WebSocket.OPEN) socket.send('next');
      }}
      onError={() => disconnect('Could not display the camera frame. Reconnect to retry.')} />}
    <p className="field-note" role="status">{status}</p>
  </section>;
}
