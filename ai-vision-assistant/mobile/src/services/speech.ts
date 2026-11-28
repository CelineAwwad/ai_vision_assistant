import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import type { Settings } from '../types';
import { normalizeServer } from './api';

let cancel: (() => void) | undefined;
export function stopSpeech() { cancel?.(); }

export async function speak(text: string, settings: Settings): Promise<void> {
  stopSpeech();
  const controller = new AbortController();
  const file = new File(Paths.cache, `voice-${Date.now()}-${Math.random().toString(16).slice(2)}.wav`);
  let player: ReturnType<typeof createAudioPlayer> | undefined;
  let subscription: { remove(): void } | undefined;
  let finishPlayback: (() => void) | undefined;
  let playbackTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => { controller.abort(); finishPlayback?.(); };
  cancel = stop;
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; stop(); }, 120000);
  try {
    const response = await fetch(normalizeServer(settings.server) + '/speech', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ text, language: settings.language, rate: settings.rate }),
    });
    if (!response.ok) throw new Error('The local voice is unavailable. Check the backend speech setup.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (controller.signal.aborted) return;
    file.create(); file.write(bytes);
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (controller.signal.aborted) return;
    player = createAudioPlayer(file.uri, { updateInterval: 100 });
    await new Promise<void>((resolve, reject) => {
      finishPlayback = resolve;
      subscription = player!.addListener('playbackStatusUpdate', status => {
        if (status.error) reject(new Error('Audio playback failed.'));
        else if (status.didJustFinish) resolve();
      });
      playbackTimer = setTimeout(() => reject(new Error('Audio playback timed out.')), 90000);
      player!.play();
    });
    if (timedOut) throw new Error('Speech took too long. Please try again.');
  } catch (error) {
    if (timedOut) throw new Error('Speech took too long. Please try again.');
    if (!controller.signal.aborted) throw error;
  } finally {
    clearTimeout(timeout); clearTimeout(playbackTimer);
    subscription?.remove(); player?.remove();
    if (file.exists) file.delete();
    if (cancel === stop) cancel = undefined;
  }
}
