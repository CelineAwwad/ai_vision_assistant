import { advanceWarning } from './warnings';
import './speechQueue.test';
import { speechChunks } from './speechChunks';
import { textLanguage } from './language';
import { microphoneLevel } from './audioLevel';
import { SpeechWindow, isCameraQuestion } from './listening';
import { postVoiceForm, usableTranscript, wavUploadForm } from './voice';
import { askSavedFrame, askWhileLive, getSavedFrames, savedFrameImage, type SavedFrame } from './frames';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeServer, request, searchPath, spokenResult, upload } from './api';

test('live voice questions pass the utterance snapshot to automatic history routing', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://localhost:8000/live/SESSION/ask');
    assert.deepEqual(JSON.parse(init.body as string), { question: 'What was here a minute ago?', language: 'en', anchor_id: 42 });
    return Response.json({ source: 'history', answer: 'A desk.', captured_at: '2026-11-27T12:00:00Z' });
  });
  const reply = await askWhileLive('http://localhost:8000', 'SESSION', 42, 'What was here a minute ago?', 'en', new AbortController().signal);
  assert.equal(reply.source, 'history');
});

test('failed earlier-frame lookup surfaces the error without requesting a current frame', async t => {
  const mocked = t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: 'Earlier frames are unavailable.' }, { status: 503 }));
  await assert.rejects(askWhileLive('http://localhost:8000', 'SESSION', null, 'Describe the previous frame', 'en', new AbortController().signal), /Earlier frames/);
  assert.equal(mocked.mock.callCount(), 1);
});

test('saved voice questions use the selected source and preserve the chosen language', async t => {
  const live: SavedFrame = { kind: 'live', id: 9, session_code: 'ABC123', captured_at: '2026-11-27T10:00:00Z', filename: null };
  const scan: SavedFrame = { kind: 'scan', id: 9, session_code: null, captured_at: live.captured_at, filename: 'desk.jpg' };
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.equal(init.signal?.aborted, false);
    assert.deepEqual(JSON.parse(init.body as string), { question: 'ما الموجود على الطاولة؟', language: 'ar' });
    return Response.json({ answer: 'حاسوب.', captured_at: live.captured_at });
  });
  for (const frame of [live, scan]) {
    await askSavedFrame('http://localhost:8000', frame, 'ما الموجود على الطاولة؟', 'ar', new AbortController().signal);
  }
  assert.deepEqual(calls, ['http://localhost:8000/live/ABC123/frames/9/question', 'http://localhost:8000/saved-frames/scans/9/question']);
  assert.equal(savedFrameImage('http://localhost:8000', scan), 'http://localhost:8000/frames/9/image');
  assert.equal(savedFrameImage('http://localhost:8000', live), 'http://localhost:8000/live/ABC123/frames/9/image');
});

test('expired saved image reports the error without falling back to the live camera', async t => {
  const mocked = t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: 'That frame has expired.' }, { status: 410 }));
  await assert.rejects(askSavedFrame('http://localhost:8000', {
    kind: 'live', id: 1, session_code: 'OLD', captured_at: '', filename: null,
  }, 'What was here?', 'en', new AbortController().signal), /expired/);
  assert.equal(mocked.mock.callCount(), 1);
});

test('older frame pages pass the timestamp, source and ID together', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('before'), '2026-11-27T10:00:00+02:00');
    assert.equal(params.get('before_kind'), 'scan');
    assert.equal(params.get('before_id'), '9');
    return Response.json({ frames: [], next_cursor: null });
  });
  assert.deepEqual(await getSavedFrames('http://localhost:8000', {
    before: '2026-11-27T10:00:00+02:00', before_kind: 'scan', before_id: 9,
  }, new AbortController().signal), { frames: [], next_cursor: null });
});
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


test('voice upload requests automatic language detection', () => {
  const file = new File(['audio'], 'question.wav', { type: 'audio/wav' });
  assert.equal(wavUploadForm(file, 'auto').get('language'), 'auto');
});


test('microphone indicator stays quiet on silence and responds to real PCM intensity', () => {
  assert.equal(microphoneLevel(new Int16Array()), 0);
  assert.equal(microphoneLevel(new Int16Array(1600)), 0);
  assert.equal(microphoneLevel(new Int16Array(1600).fill(50)), 0);
  const quiet = microphoneLevel(new Int16Array(1600).fill(300));
  const voice = microphoneLevel(new Int16Array(1600).fill(1800));
  assert.ok(quiet > 0 && voice > quiet && voice <= 1);
  assert.equal(microphoneLevel(new Int16Array(1600).fill(-1800)), voice);
  assert.equal(microphoneLevel(new Int16Array(1600).fill(32767)), 1);
});


test('Arabic voice transcripts are accepted without requiring formal question words or punctuation', () => {
  for (const text of ['مالون الباب', 'شو في قدامي', 'أقرأ للمكتوب على اللافتة', 'الباب مسكر']) {
    assert.deepEqual(usableTranscript({ text, language: 'ar' }), { text, language: 'ar' });
  }
  assert.deepEqual(usableTranscript({ text: ' Describe this ', language: 'en' }), { text: 'Describe this', language: 'en' });
});

test('unusable voice transcripts produce feedback instead of a silent return to listening', () => {
  assert.throws(() => usableTranscript({ text: ' ', language: null }), /clear question/);
  assert.throws(() => usableTranscript({ text: 'unrecognized language', language: 'ro' }), /Arabic or English/);
});


test('playback language follows the spoken text without a saved preference', () => {
  assert.equal(textLanguage('الباب أزرق'), 'ar');
  assert.equal(textLanguage('The door is blue.'), 'en');
  assert.equal(textLanguage('مرحباً، يوجد باب أمامك.'), 'ar');
});


test('speech chunks preserve a short Arabic sentence and its diacritics intact', () => {
  const text = 'يُوجَدُ بابٌ أزرقُ أمامَكَ، وإلى جانبه كرسيٌّ صغيرٌ.';
  assert.deepEqual(speechChunks(text), [text]);
  const first = 'الباب أمامك. ';
  const rest = 'هل تريد أن أقرأ اللافتة؟';
  assert.deepEqual(speechChunks(first + rest), [first, rest]);
});

test('speech chunks preserve decimal numbers and common dotted abbreviations', () => {
  const text = 'Dr. A. Smith measured 3.14 m in the U.S. office. Then left.';
  const parts = speechChunks(text);
  assert.deepEqual(parts, ['Dr. A. Smith measured 3.14 m in the U.S. office. ', 'Then left.']);
  assert.deepEqual(speechChunks('العدد ٣.١٤ مكتوب هنا.'), ['العدد ٣.١٤ مكتوب هنا.']);
});

test('long speech splits at clauses and words without losing Arabic punctuation or text', () => {
  const text = 'يوجد باب في الأمام، ' + 'وتوجد طاولة إلى جانبه '.repeat(7) + '؛ ثم تظهر نافذة كبيرة.\n  هذا هو المشهد.';
  const normalized = text.replace(/\s+/gu, ' ').trim();
  const parts = speechChunks(text, 80);
  assert.equal(parts.join(''), normalized);
  assert.ok(parts.every(part => part.length <= 80 && part.trim().length > 0));
  assert.equal(parts[0], 'يوجد باب في الأمام، ');
});

test('speech chunk fallback is bounded and retains long words, emojis and combining marks', () => {
  const text = 'بَ'.repeat(180) + '😀'.repeat(160);
  const parts = speechChunks(text, 79);
  assert.equal(parts.join(''), text);
  assert.ok(parts.every(part => part.length <= 79));
  assert.ok(parts.every(part => !/^\p{M}/u.test(part)));
  assert.ok(parts.every(part => !/^[\uDC00-\uDFFF]/u.test(part)));
  assert.deepEqual(speechChunks('  \n\t '), []);
  assert.throws(() => speechChunks('hello', 0), RangeError);
});


test('a returning hazard restores its banner without repeating speech during cooldown', () => {
  const first = advanceWarning('Door ahead', 0, 1000, { text: '', at: 0 })!;
  assert.equal(first.warning?.announce, true);
  const clear = advanceWarning('', 0, 2000, first.lastAnnounced)!;
  assert.equal(clear.warning, null);
  const returned = advanceWarning('Door ahead', 0, 3000, clear.lastAnnounced)!;
  assert.equal(returned.warning?.text, 'Door ahead');
  assert.equal(returned.warning?.at, 3000);
  assert.equal(returned.warning?.announce, false);
  const repeated = advanceWarning('Door ahead', 0, 21000, returned.lastAnnounced)!;
  assert.equal(repeated.warning?.announce, true);
});

test('stale checks cannot clear or revive a hazard banner', () => {
  const last = { text: 'Door ahead', at: 1000 };
  assert.equal(advanceWarning('', 10001, 12000, last), null);
  assert.equal(advanceWarning('Door ahead', 10000, 12000, last), null);
  assert.equal(advanceWarning('Door ahead', NaN, 12000, last), null);
});
