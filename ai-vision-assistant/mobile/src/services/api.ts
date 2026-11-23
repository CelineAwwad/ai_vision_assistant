import type { Analysis, Frame, SearchMode } from '../types';

export function normalizeServer(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Enter a full server address, such as http://192.168.1.20:8000.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTP or HTTPS address without credentials, query, or fragment.');
  }
  return url.toString().replace(/\/+$/, '');
}

export function nativeLiveURL(server: string) {
  const url = new URL(normalizeServer(server));
  if (url.protocol !== 'https:' || url.pathname !== '/api') {
    throw new Error('Save your computer’s HTTPS address ending in /api in Settings.');
  }
  return new URL('/live-camera', url.origin);
}

export async function request<T>(server: string, path: string, init: RequestInit = {}, timeout = 20000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(normalizeServer(server) + path, { ...init, signal: controller.signal });
    const body: unknown = await response.json().catch(() => null);
    // A storage failure still contains useful image analysis: present it with a not-saved warning.
    if (response.status === 503 && path === '/frames' && body && typeof body === 'object' && 'storage_status' in body && 'objects' in body && 'text' in body) return body as T;
    if (!response.ok) {
      const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : undefined;
      throw new Error(typeof detail === 'string' ? detail : `Server returned ${response.status}. Please try again.`);
    }
    return body as T;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The server took too long. Check History before uploading again; processing may still finish.');
    if (error instanceof TypeError) throw new Error('Cannot reach the server. Check its address, Wi-Fi connection, and that the backend is running.');
    throw error;
  } finally { clearTimeout(timer); }
}

export function searchPath(mode: SearchMode, query: string, start: string, end: string): string {
  if (mode === 'recent') return '/memory/frames';
  if (mode === 'time') {
    const from = new Date(start); const to = new Date(end);
    if (!start.trim() || !end.trim() || !Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from > to) {
      throw new Error('Enter valid start and end dates, with the start before the end.');
    }
    return `/memory/frames?since=${encodeURIComponent(from.toISOString())}&until=${encodeURIComponent(to.toISOString())}`;
  }
  if (!query.trim()) throw new Error('Enter something to search for.');
  return '/memory/frames?q=' + encodeURIComponent(query.trim());
}

export function sessionHeader(token: string) {
  return { 'X-Memory-Session': token };
}

export async function getFrames(server: string, token: string, mode: SearchMode, query = '', start = '', end = '') {
  const rows = await request<Frame[]>(server, searchPath(mode, query, start, end), { headers: sessionHeader(token) });
  if (mode !== 'object' && mode !== 'text') return rows;
  const term = query.trim().normalize('NFKC').toLowerCase();
  return rows.filter(row => {
    const values = mode === 'object'
      ? row.objects_detected?.map(object => object.label)
      : row.ocr?.map(line => line.text);
    return values?.some(value => value.normalize('NFKC').toLowerCase().includes(term));
  });
}

export function postJSON<T>(server: string, path: string, token: string, body: unknown, timeout = 20000) {
  return request<T>(server, path, { method: 'POST',
    headers: { ...sessionHeader(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, timeout);
}

export function transcribe(server: string, file: Blob, language: string) {
  const form = new FormData();
  form.append('file', file, 'question.m4a');
  form.append('language', language);
  return request<{text: string; language: string | null}>(server, '/transcribe', { method: 'POST', body: form }, 65000);
}

export function upload(server: string, file: Blob & { readonly name: string }, token?: string) {
  const form = new FormData();
  // Expo's multipart encoder reads Blob/File bytes; URI-only objects are unsupported.
  form.append('file', file);
  return request<Analysis>(server, '/frames', { method: 'POST', body: form, headers: token ? sessionHeader(token) : undefined }, 200000);
}

export function spokenResult(result: Analysis): string {
  if (result.status === 'skipped') return 'This photo could not be processed. ' + qualityMessage(result);
  if (result.status === 'error') return 'The photo could not be analyzed. Please try again.';
  return [result.status === 'partial' ? 'Some analysis is unavailable.' : '', result.scene_description,
    result.objects.length ? 'Objects detected: ' + result.objects.map(o => o.label).join(', ') + '.' : '',
    result.text.length ? 'Recognized text: ' + result.text.map(t => t.text).join('. ') : '',
  ].filter(Boolean).join(' ') || 'No objects or text were recognized. Try another photo.';
}
export function qualityMessage(result: Analysis): string {
  const labels: Record<string, string> = { blurry: 'Hold your phone steady and try again.', too_dark: 'Try a brighter location.', too_bright: 'Point away from bright light.', duplicate: 'Try a different view.' };
  return result.quality?.reasons?.map(r => labels[r] || r.replace(/_/g, ' ')).join(' ') || 'Try another photo with good lighting.';
}
