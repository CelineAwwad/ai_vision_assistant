import { useEffect, useRef, useState } from 'react';

const formats = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
type Phase = 'idle' | 'permission' | 'recording' | 'finishing';
type Recording = { stream?: MediaStream; recorder?: MediaRecorder; timer?: number };

export function useMicrophone(onRecording: (audio: Blob) => Promise<void>) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const active = useRef<Recording | null>(null);
  const supported = typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof window.MediaRecorder === 'function';

  useEffect(() => () => {
    const session = active.current;
    active.current = null;
    if (session) {
      window.clearTimeout(session.timer);
      session.stream?.getTracks().forEach(track => track.stop());
    }
  }, []);

  function cancel() {
    const session = active.current;
    active.current = null;
    if (session) {
      window.clearTimeout(session.timer);
      session.stream?.getTracks().forEach(track => track.stop());
    }
    setPhase('idle');
  }

  function stop() {
    const recorder = active.current?.recorder;
    if (recorder?.state === 'recording') {
      setPhase('finishing');
      recorder.stop();
    }
  }

  async function start() {
    if (!supported || active.current) return;
    const session: Recording = {};
    active.current = session;
    setError('');
    setPhase('permission');

    function release() {
      window.clearTimeout(session.timer);
      session.stream?.getTracks().forEach(track => track.stop());
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (active.current !== session) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      session.stream = stream;
      const format = formats.find(value => MediaRecorder.isTypeSupported(value));
      const recorder = new MediaRecorder(stream, format ? { mimeType: format } : undefined);
      session.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (active.current !== session) return;
        active.current = null;
        release();
        setError('Recording failed. Check your microphone and try again.');
        setPhase('idle');
      };
      recorder.onstop = async () => {
        release();
        if (active.current !== session) return;
        setPhase('finishing');
        try {
          const audio = new Blob(chunks, { type: chunks[0]?.type || recorder.mimeType });
          if (audio.size) await onRecording(audio);
          else setError('No audio was recorded. Try again.');
        } catch {
          if (active.current === session) setError('Could not process the recording. Try again.');
        } finally {
          if (active.current === session) {
            active.current = null;
            setPhase('idle');
          }
        }
      };
      recorder.start();
      setPhase('recording');
      session.timer = window.setTimeout(stop, 29_000);
    } catch (cause) {
      release();
      if (active.current !== session) return;
      active.current = null;
      setPhase('idle');
      const name = cause instanceof DOMException ? cause.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setError('Microphone permission was denied. Allow access in your browser and try again.');
      } else if (name === 'NotFoundError') {
        setError('No microphone was found.');
      } else {
        setError('Could not start recording. Check your microphone and browser.');
      }
    }
  }

  return { phase, error, supported, start, stop, cancel };
}
