import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import { textLanguage } from './language';
import { speechChunks } from './speechChunks';
import { playSpeechQueue } from './speechQueue';
import type { Settings } from '../types';
import { normalizeServer } from './api';

let cancel: (() => void) | undefined;
export function stopSpeech() { cancel?.(); }


export async function speak(text: string, settings: Settings, language?: 'en' | 'ar'): Promise<void> {
  stopSpeech();
  const sections = speechChunks(text);
  if (!sections.length) return;
  const voice = language ?? textLanguage(text);
  const controller = new AbortController();
  const files = new Set<File>();
  let player: ReturnType<typeof createAudioPlayer> | undefined;
  let subscription: { remove(): void } | undefined;
  let finishPlayback: (() => void) | undefined;
  let playbackFailure: unknown;
  let playbackTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    controller.abort();
    try { player?.pause(); } catch { /* Playback may already be released. */ }
    finishPlayback?.();
  };
  cancel = stop;

  function removeFile(file: File) {
    try { if (file.exists) file.delete(); } catch { /* Cache cleanup is best effort. */ }
    files.delete(file);
  }

  async function prepare(section: string): Promise<File> {
    // Resolve prefetch errors as data so they cannot reject unhandled during playback.
    const requestController = new AbortController();
    const abort = () => requestController.abort();
    controller.signal.addEventListener('abort', abort);
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; abort(); }, 60000);
    try {
      if (controller.signal.aborted) throw new Error('Speech cancelled.');
      const response = await fetch(normalizeServer(settings.server) + '/speech', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: requestController.signal,
        body: JSON.stringify({ text: section, language: voice, rate: settings.rate }),
      });
      if (!response.ok) throw new Error('The local voice is unavailable. Check the backend speech setup.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (controller.signal.aborted) throw new Error('Speech cancelled.');
      const file = new File(Paths.cache, `voice-${Date.now()}-${Math.random().toString(16).slice(2)}.wav`);
      files.add(file);
      file.create(); file.write(bytes);
      return file;
    } catch (error) {
      throw timedOut ? new Error('Speech took too long. Please try again.') : error;
    } finally {
      clearTimeout(timeout);
      controller.signal.removeEventListener('abort', abort);
    }
  }

  try {
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    await playSpeechQueue(sections, prepare, async file => {
      player = createAudioPlayer(file.uri, { updateInterval: 100 });
      try {
        await new Promise<void>((resolve, reject) => {
          finishPlayback = resolve;
          subscription = player!.addListener('playbackStatusUpdate', status => {
            if (status.error) reject(new Error('Audio playback failed.'));
            else if (status.didJustFinish) resolve();
          });
          playbackTimer = setTimeout(() => reject(new Error('Audio playback timed out.')), 90000);
          player!.play();
        });
      } catch (error) {
        playbackFailure = error;
        stop();
        throw error;
      } finally {
        clearTimeout(playbackTimer);
        finishPlayback = undefined;
        subscription?.remove(); subscription = undefined;
        player?.remove(); player = undefined;
        removeFile(file);
      }
    }, controller.signal);
  } catch (error) {
    if (playbackFailure || !controller.signal.aborted) throw error;
  } finally {
    stop();
    if (cancel === stop) cancel = undefined;
    for (const file of files) removeFile(file);
  }
}
