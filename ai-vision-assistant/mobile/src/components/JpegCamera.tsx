import { useEffect, useRef, useState } from 'react';
import { CameraView } from 'expo-camera';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { normalizeServer } from '../services/api';

export function JpegCamera({ server, id, token, onStatus }: {
  server: string; id: string; token: string; onStatus: (status: string, failed?: boolean) => void;
}) {
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const address = new URL(normalizeServer(server) + '/live/' + id + '/send-jpeg');
    address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(address.toString());
    let stopped = false;
    let interval = 500;
    let captureInterval = 500;
    let lastCapture = 0;
    let lastSend = 0;
    let next: ReturnType<typeof setTimeout>;
    let deadline: ReturnType<typeof setTimeout>;

    function fail(message: string) {
      if (stopped) return;
      stopped = true;
      clearTimeout(next);
      clearTimeout(deadline);
      socket.close();
      onStatus(message, true);
    }

    function wait() {
      clearTimeout(deadline);
      deadline = setTimeout(() => fail('Camera connection timed out. Start a new session to reconnect.'), 12000);
    }

    async function sendFrame() {
      if (stopped || !camera.current) return;
      let original: File | undefined;
      let resized: File | undefined;
      try {
        wait();
        lastCapture = Date.now();
        const photo = await camera.current.takePictureAsync({ quality: 0.55, shutterSound: false });
        original = new File(photo.uri);
        if (stopped || socket.readyState !== WebSocket.OPEN) return;
        const context = ImageManipulator.manipulate(photo.uri);
        if (photo.width >= photo.height) context.resize({ width: 640, height: null });
        else context.resize({ width: null, height: 640 });
        const image = await (await context.renderAsync()).saveAsync({ compress: 0.65, format: SaveFormat.JPEG });
        resized = new File(image.uri);
        const bytes = await resized.arrayBuffer();
        if (!stopped && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ captured_ms: lastCapture }));
          socket.send(bytes);
          lastSend = Date.now();
        }
      } catch {
        fail('Camera could not capture or send a frame. Restart the camera to reconnect.');
      } finally {
        for (const file of [original, resized]) {
          try { if (file?.exists) file.delete(); } catch { /* The OS may have already removed the cache file. */ }
        }
      }
    }

    wait();
    socket.onopen = () => socket.send(token);
    socket.onmessage = event => {
      if (stopped) return;
      clearTimeout(deadline);
      try {
        const reply = JSON.parse(event.data);
        if (reply.type === 'ready') {
          interval = Math.max(17, Number(reply.interval_ms) || 500);
          captureInterval = Math.max(17, Number(reply.capture_interval_ms) || interval);
        }
        else if (reply.type !== 'ack') throw new Error();
        if (reply.status === 'privacy_unavailable') {
          onStatus('Face privacy is unavailable. Camera frames are blocked.');
        }
        if (reply.status === 'accepted') onStatus('Camera connected.');
        const now = Date.now();
        next = setTimeout(() => void sendFrame(),
          Math.max(0, lastSend + interval - now, lastCapture + captureInterval - now));
      } catch {
        fail('Unexpected camera response. Restart the camera to reconnect.');
      }
    };
    socket.onerror = () => fail('Camera connection failed. Check Wi-Fi and HTTPS settings.');
    socket.onclose = () => fail('Camera disconnected. Start a new session to reconnect.');
    return () => {
      stopped = true;
      clearTimeout(next);
      clearTimeout(deadline);
      socket.close();
    };
  }, [ready, server, id, token, onStatus]);

  return <CameraView accessibilityLabel="Live camera preview" facing="back" mute
    style={{ height: 220, borderRadius: 12 }}
    onCameraReady={() => setReady(true)}
    onMountError={() => onStatus('Camera preview could not start. Check camera permissions.', true)} />;
}
