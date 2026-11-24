import { normalizeServer } from './api';

/** Expo's multipart encoder takes the part MIME from File.type, inferred by iOS. */
export function wavUploadForm(file: Blob & { readonly name: string }, language: 'en' | 'ar'): FormData {
  // SpeechWindow writes PCM in a RIFF/WAVE container, so its MIME is known.
  Object.defineProperty(file, 'type', { value: 'audio/wav', configurable: true });
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('language', language);
  return form;
}

export async function postVoiceForm<T>(server: string, path: '/transcribe' | '/frames', form: FormData, signal: AbortSignal): Promise<T> {
  const url = normalizeServer(server) + path;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { method: 'POST', body: form, signal });
    const data = await response.json();
    if (response.ok) return data as T;
    // Live object detection shares the inference lock. Retry only a rejected job.
    if (response.status === 503 && data.detail === 'Inference is busy. Try again shortly.' && attempt < 4) {
      await new Promise(resolve => setTimeout(resolve, 300));
      continue;
    }
    throw new Error(typeof data.detail === 'string' ? data.detail : 'The voice request failed.');
  }
}
