import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playSpeechQueue } from './speechQueue';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('speech prepares one section ahead while preserving playback order', async () => {
  const started = deferred(), release = deferred();
  const prepared: string[] = [], played: string[] = [];
  const job = playSpeechQueue(['one', 'two', 'three'], async text => { prepared.push(text); return text; }, async text => {
    played.push(text);
    if (text === 'one') { started.resolve(); await release.promise; }
  }, new AbortController().signal);
  await started.promise;
  assert.deepEqual(prepared, ['one', 'two']);
  assert.deepEqual(played, ['one']);
  release.resolve(); await job;
  assert.deepEqual(played, ['one', 'two', 'three']);
});

test('warning interruption prevents queued answer sections from playing', async () => {
  const controller = new AbortController();
  const played: string[] = [];
  await playSpeechQueue(['answer one', 'answer two', 'answer three'], async text => text, async text => {
    played.push(text); controller.abort();
  }, controller.signal);
  assert.deepEqual(played, ['answer one']);
});

test('prefetch failure is reported after the current section without an unhandled rejection', async () => {
  const played: string[] = [];
  await assert.rejects(playSpeechQueue(['one', 'two'], async text => {
    if (text === 'two') throw new Error('voice offline');
    return text;
  }, async text => { played.push(text); await new Promise(resolve => setTimeout(resolve, 5)); }, new AbortController().signal), /voice offline/);
  assert.deepEqual(played, ['one']);
});

test('a cancelled speech queue never starts a request', async () => {
  const controller = new AbortController(); controller.abort();
  await playSpeechQueue(['one'], async () => { assert.fail('request after stop'); }, async () => { assert.fail('playback after stop'); }, controller.signal);
});
