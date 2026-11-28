import { normalizeServer } from './api';

export type SavedFrame = { id: number; captured_at: string; filename: string | null } & (
  { kind: 'live'; session_code: string } | { kind: 'scan'; session_code: null }
);
export type FrameCursor = { before: string; before_kind: 'live' | 'scan'; before_id: number };
export type FramePage = { frames: SavedFrame[]; next_cursor: FrameCursor | null };
export type SavedAnswer = { answer: string; captured_at: string; question_saved?: boolean; cached?: boolean };
export type LiveAnswer = { source: 'upload' } | {
  source: 'current' | 'history'; answer: string; captured_at: string | null; question_saved?: boolean;
};

export function askWhileLive(server: string, code: string, anchorId: number | null, question: string,
  language: 'en' | 'ar', signal: AbortSignal): Promise<LiveAnswer> {
  return savedRequest(server, `/live/${encodeURIComponent(code)}/ask`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, language, anchor_id: anchorId }),
  }, signal);
}

export function savedFrameImage(server: string, frame: SavedFrame): string {
  const base = normalizeServer(server);
  return frame.kind === 'live'
    ? `${base}/live/${encodeURIComponent(frame.session_code)}/frames/${frame.id}/image`
    : `${base}/frames/${frame.id}/image`;
}

async function savedRequest<T>(server: string, path: string, init: RequestInit, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const url = normalizeServer(server) + path;
    let response: Response;
    try { response = await fetch(url, { ...init, signal }); }
    catch (error) {
      if (signal.aborted) throw error;
      throw new Error('Cannot reach saved frames. Check your server address, Wi-Fi, and that the backend is running.');
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data) return data as T;
    if (response.status === 503 && data?.detail === 'Inference is busy. Try again shortly.' && attempt < 4) {
      await new Promise(resolve => setTimeout(resolve, 300));
      if (signal.aborted) throw new Error('Request cancelled.');
      continue;
    }
    throw new Error(typeof data?.detail === 'string' ? data.detail : 'Saved frames are unavailable. Check your server connection.');
  }
}

export function getSavedFrames(server: string, cursor: FrameCursor | null, signal: AbortSignal): Promise<FramePage> {
  const params = new URLSearchParams({ limit: '24' });
  if (cursor) {
    params.set('before', cursor.before);
    params.set('before_kind', cursor.before_kind);
    params.set('before_id', String(cursor.before_id));
  }
  return savedRequest(server, '/saved-frames?' + params, {}, signal);
}

export function askSavedFrame(server: string, frame: SavedFrame, question: string, language: 'en' | 'ar', signal: AbortSignal): Promise<SavedAnswer> {
  const path = frame.kind === 'live'
    ? `/live/${encodeURIComponent(frame.session_code)}/frames/${frame.id}/question`
    : `/saved-frames/scans/${frame.id}/question`;
  return savedRequest(server, path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, language }),
  }, signal);
}
