import { SpeechWindow, isCameraQuestion } from './listening';
import { postVoiceForm, wavUploadForm } from './voice';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeServer, request, searchPath, spokenResult, upload } from './api';
test('normalizes addresses and rejects credentials and non-HTTP schemes', () => {
  assert.equal(normalizeServer(' http://192.168.1.2:8000/ '), 'http://192.168.1.2:8000');
  for (const address of ['localhost:8000', 'file:///tmp/a', 'http://user:pass@host', 'http://host?key=abc']) assert.throws(() => normalizeServer(address));
});
test('search paths encode user text and reject invalid date ranges', () => {
  assert.equal(searchPath('meaning', 'chair & table', '', ''), '/frames/semantic-search?query=chair%20%26%20table');
  assert.equal(searchPath('object', 'chair', '', ''), '/frames/search?object_name=chair');
  assert.equal(searchPath('text', 'hello', '', ''), '/frames/search-text?query=hello');
  assert.throws(() => searchPath('text', ' ', '', ''));
  assert.throws(() => searchPath('time', '', 'bad', 'date'));
  assert.throws(() => searchPath('time', '', '2026-11-17', '2026-11-16'));
  assert.match(searchPath('time', '', '2026-11-16T10:00:00Z', '2026-11-16T11:00:00Z'), /start=2026-11-16T10%3A00/);
});
test('speaks quality guidance rather than claiming a successful scan', () => {
  assert.match(spokenResult({ filename: 'a.jpg', status: 'skipped', storage_status: 'not_saved', objects: [], text: [], errors: [], quality: { reasons: ['blurry'] } }), /steady/);
});
test('preserves useful analysis on storage failure and reports ordinary errors', async t => {
  const analysis = { objects: [], text: [], storage_status: 'error' };
  const mocked = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(analysis), { status: 503 }));
  assert.deepEqual(await request('http://localhost:8000', '/frames'), analysis);
  mocked.mock.mockImplementation(async () => new Response(JSON.stringify({ detail: 'Image is too large' }), { status: 413 }));
  await assert.rejects(request('http://localhost:8000', '/frames'), /too large/);
});
test('connection failures produce an actionable message', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Network request failed'); });
  await assert.rejects(request('http://localhost:8000', '/health'), /Wi-Fi/);
});

test('uploads actual JPEG bytes as a named file in a multipart request', async t => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const image = new File([jpeg], 'camera-photo.jpg', { type: 'image/jpeg' });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    calls++;
    assert.equal(input, 'http://localhost:8000/frames');
    assert.equal(init?.method, 'POST');
    // Serialize and parse the actual body, rather than mocking FormData.append.
    const encoded = new Request(input, init);
    assert.match(encoded.headers.get('content-type') || '', /^multipart\/form-data; boundary=/);
    const decoded = await encoded.formData();
    assert.deepEqual([...decoded.keys()], ['file']);
    const part = decoded.get('file');
    assert.ok(part instanceof File);
    assert.equal(part.name, 'camera-photo.jpg');
    assert.equal(part.type, 'image/jpeg');
    assert.deepEqual(new Uint8Array(await part.arrayBuffer()), jpeg);
    return new Response(JSON.stringify({ status: 'processed', storage_status: 'saved' }));
  });
  const result = await upload('http://localhost:8000', image);
  assert.equal(result.storage_status, 'saved');
  assert.equal(calls, 1);
});

test('live questions retry a busy inference lock with the original frame and question', async t => {
  const form = new FormData();
  form.append('question', 'What is ahead?');
  form.append('file', new Blob(['frame'], { type: 'image/jpeg' }), 'live.jpg');
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://localhost:8000/frames');
    assert.equal(init.body, form);
    calls++;
    return calls === 1
      ? Response.json({ detail: 'Inference is busy. Try again shortly.' }, { status: 503 })
      : Response.json({ scene_status: 'generated', answer: 'A bus.' });
  });
  const reply = await postVoiceForm<{ answer: string }>('http://localhost:8000', '/frames', form, new AbortController().signal);
  assert.equal(reply.answer, 'A bus.');
  assert.equal(calls, 2);
});

test('unavailable transcription surfaces the backend message without replaying audio', async t => {
  const mocked = t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: 'Transcription unavailable' }, { status: 503 }));
  await assert.rejects(postVoiceForm('http://localhost:8000', '/transcribe', new FormData(), new AbortController().signal), /Transcription unavailable/);
  assert.equal(mocked.mock.callCount(), 1);
});

test('hands-free capture ignores silence and clicks, ends on a pause and produces a bounded WAV', () => {
  const win = new SpeechWindow(16000);
  const quiet = new Int16Array(1600);
  const loud = new Int16Array(1600).fill(1600);
  for (let i = 0; i < 400; i++) assert.equal(win.push(quiet), 'waiting');
  assert.equal(win.push(loud), 'waiting');
  assert.equal(win.push(quiet), 'waiting');
  assert.equal(win.push(loud), 'waiting');
  assert.equal(win.push(loud), 'speech');
  for (let i = 0; i < 11; i++) assert.equal(win.push(quiet), 'speech');
  assert.equal(win.push(quiet), 'complete');
  const wav = win.wav();
  assert.equal(Buffer.from(wav.subarray(0, 4)).toString(), 'RIFF');
  assert.equal(new DataView(wav.buffer).getUint32(24, true), 16000);
  assert.equal(new DataView(wav.buffer).getUint32(40, true), wav.length - 44);
  assert.ok(wav.length < 64044);
});
test('continuous speech is capped before the backend duration limit', () => {
  const win = new SpeechWindow(16000);
  const loud = new Int16Array(1600).fill(3000);
  let state;
  for (let i = 0; i < 240; i++) state = win.push(loud);
  assert.equal(state, 'complete');
});
test('English and Arabic questions and visual commands trigger answers', () => {
  for (const q of ['What is on the table', 'Is the door open', 'Read the label', 'شو مكتوب هون', 'هل الباب مفتوح؟']) assert.equal(isCameraQuestion(q), true);
  for (const q of ['', 'Thank you.', 'The room is quiet.', 'شكرا']) assert.equal(isCameraQuestion(q), false);
});

test('voice upload serializes a named audio/wav part even with a different platform MIME', async () => {
  const capture = new SpeechWindow(16000);
  capture.push(new Int16Array(1600).fill(1200));
  const wav = capture.wav();
  for (const [type, language] of [['audio/vnd.wave', 'en'], ['application/octet-stream', 'ar'], ['', 'en']] as const) {
    const file = new File([wav], 'question.wav', { type });
    const request = new Request('http://localhost/transcribe', { method: 'POST', body: wavUploadForm(file, language) });
    const form = await request.formData();
    const part = form.get('file') as File;
    assert.equal(part.name, 'question.wav');
    assert.equal(part.type, 'audio/wav');
    assert.deepEqual(new Uint8Array(await part.arrayBuffer()), wav);
    assert.equal(form.get('language'), language);
  }
});
