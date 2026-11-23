import { useEffect, useRef, useState } from 'react';

type Viewer = { peer: RTCPeerConnection; id: string; token: string; abort: AbortController; admitted: boolean };

export function LiveCamera({ apiUrl }: { apiUrl: string }) {
  const [enabled, setEnabled] = useState(false);
  const [code, setCode] = useState('');
  const [viewing, setViewing] = useState(false);
  const [status, setStatus] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const current = useRef<Viewer | null>(null);

  function release(viewer: Viewer) {
    viewer.abort.abort();
    viewer.peer.close();
    if (viewer.admitted) {
      void fetch(apiUrl + '/live/' + viewer.id + '/view', {
        method: 'DELETE', headers: { 'X-Live-Viewer': viewer.token }, keepalive: true,
      }).catch(() => {});
    }
  }

  function disconnect(message: string) {
    const viewer = current.current;
    current.current = null;
    if (viewer) release(viewer);
    if (video.current) video.current.srcObject = null;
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
      const viewer = current.current;
      current.current = null;
      if (viewer) release(viewer);
    };
  }, [apiUrl]);

  async function connect() {
    if (current.current) return;
    const pair = code.trim().match(/^([a-f0-9]{32})\.([a-f0-9]{64})$/);
    if (!pair) { setStatus('Paste the pairing code shown on the phone.'); return; }
    if (typeof RTCPeerConnection !== 'function') { setStatus('This browser does not support WebRTC.'); return; }
    const peer = new RTCPeerConnection({ iceServers: [] });
    const viewer = { peer, id: pair[1], token: pair[2], abort: new AbortController(), admitted: false };
    current.current = viewer;
    setViewing(true);
    setStatus('Connecting to the phone…');
    peer.ontrack = event => {
      if (current.current !== viewer || !video.current) return;
      video.current.srcObject = new MediaStream([event.track]);
      event.track.onended = () => {
        if (current.current === viewer) disconnect('The phone camera stopped.');
      };
    };
    peer.onconnectionstatechange = () => {
      if (current.current !== viewer) return;
      if (peer.connectionState === 'connected') setStatus('Live camera connected.');
      if (['failed', 'closed', 'disconnected'].includes(peer.connectionState)) {
        disconnect('Camera disconnected. Check the phone and reconnect.');
      }
    };

    try {
      peer.addTransceiver('video', { direction: 'recvonly' });
      await peer.setLocalDescription(await peer.createOffer());
      for (let n = 0; n < 80 && peer.iceGatheringState !== 'complete' && !viewer.abort.signal.aborted; n++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (viewer.abort.signal.aborted) return;
      if (peer.iceGatheringState !== 'complete' || !peer.localDescription) {
        throw new Error('No WebRTC network route was found.');
      }
      const response = await fetch(apiUrl + '/live/' + viewer.id + '/view', {
        method: 'POST', signal: viewer.abort.signal,
        headers: { 'Content-Type': 'application/json', 'X-Live-Viewer': viewer.token },
        body: JSON.stringify(peer.localDescription),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Could not view the camera.');
      viewer.admitted = true;
      if (!viewer.abort.signal.aborted) await peer.setRemoteDescription(data);
      else release(viewer);
    } catch (cause) {
      if (current.current === viewer) disconnect(cause instanceof Error ? cause.message : 'Live video failed.');
    }
  }

  if (!enabled) return null;
  return <section className="card live-card" aria-labelledby="live-heading">
    <header className="card-heading"><h2 id="live-heading">Live mobile camera</h2></header>
    <form className="live-pairing" onSubmit={event => { event.preventDefault(); void connect(); }}>
      <div className="field">
        <label htmlFor="live-pairing">Phone pairing code</label>
        <input id="live-pairing" value={code} maxLength={97} spellCheck={false} autoComplete="off"
          disabled={viewing} onChange={event => setCode(event.target.value)} />
      </div>
      <button type="submit" className="button button--primary" disabled={!code.trim() || viewing}>Connect camera</button>
      {viewing && <button type="button" className="button button--quiet"
        onClick={() => disconnect('Disconnected.')}>Disconnect</button>}
    </form>
    <video ref={video} className="live-video" aria-label="Live mobile video"
      hidden={!viewing} autoPlay playsInline muted controls />
    <p className="field-note" role="status">{status}</p>
  </section>;
}
