import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getFrames, normalizeServer, request, searchPath, spokenResult, transcribe, upload } from './api';
test('normalizes addresses and rejects credentials and non-HTTP schemes', () => {
  assert.equal(normalizeServer(' http://192.168.1.2:8000/ '), 'http://192.168.1.2:8000');
  for (const address of ['localhost:8000', 'file:///tmp/a', 'http://user:pass@host', 'http://host?key=abc']) assert.throws(() => normalizeServer(address));
});
test('search paths encode user text and reject invalid date ranges', () => {
  assert.equal(searchPath('meaning', 'chair & table', '', ''), '/memory/frames?q=chair%20%26%20table');
  assert.equal(searchPath('object', 'chair', '', ''), '/memory/frames?q=chair');
  assert.equal(searchPath('text', 'hello', '', ''), '/memory/frames?q=hello');
  assert.throws(() => searchPath('text', ' ', '', ''));
  assert.throws(() => searchPath('time', '', 'bad', 'date'));
  assert.throws(() => searchPath('time', '', '2026-11-17', '2026-11-16'));
  assert.match(searchPath('time', '', '2026-11-16T10:00:00Z', '2026-11-16T11:00:00Z'), /since=2026-11-16T10%3A00/);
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

test('history uses scoped memory endpoints and never exposes the token in the URL', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  await getFrames('http://localhost:8000', 'session-token', 'meaning', 'باب');
  const [address, options] = fetch.mock.calls[0].arguments as unknown as [string, RequestInit];
  assert.equal(new URL(address).searchParams.get('q'), 'باب');
  assert.equal(new URL(address).pathname, '/memory/frames');
  assert.equal(new Headers(options.headers).get('X-Memory-Session'), 'session-token');
});

test('object and text modes keep matches in their requested fields', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([
    { id:1, objects_detected:[{label:'chair'}], ocr:[] },
    { id:2, objects_detected:[], ocr:[{text:'CHAIR'}] },
    { id:3, scene_description:'A chair', objects_detected:[], ocr:[] },
  ]));
  const host = 'http://localhost:8000';
  assert.deepEqual((await getFrames(host, 'key', 'object', 'chair')).map(row => row.id), [1]);
  assert.deepEqual((await getFrames(host, 'key', 'text', 'chair')).map(row => row.id), [2]);
});

test('transcription sends a named recording and language without invoking any question endpoint', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({text:'مرحبا', language:'ar'}));
  const result = await transcribe('http://localhost:8000', new Blob(['audio'], {type:'audio/mp4'}), 'ar');
  assert.equal(result.text, 'مرحبا');
  const [address, options] = fetch.mock.calls[0].arguments as unknown as [string, RequestInit];
  assert.equal(address, 'http://localhost:8000/transcribe');
  const body = options.body as FormData;
  assert.equal(body.get('language'), 'ar');
  const audio = body.get('file');
  assert.ok(audio instanceof File);
  assert.equal(audio.name, 'question.m4a');
  assert.equal(audio.type, 'audio/mp4');
});

test('uses localized and cautious wording for obstacle announcements', async () => {
  const { obstacleMessage } = await import('./obstacleWarnings.js');
  assert.equal(obstacleMessage({ id: '1', kind: 'closed_door', uncertain: false }, 'en'),
    'Careful! There is a closed door ahead.');
  assert.equal(obstacleMessage({ id: '1', kind: 'wall', uncertain: false }, 'ar'),
    'دير بالك! في حيط قدّامك.');
  assert.equal(obstacleMessage({ id: '1', kind: 'closed_door', uncertain: false }, 'ar'),
    'دير بالك! في باب مسكّر قدّامك.');
  assert.match(obstacleMessage({ id: '1', kind: 'wall', uncertain: true }, 'en'), /may be a wall/);
});
