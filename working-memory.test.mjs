import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { messageKey, recordTurn, recall, recentFragments } from './working-memory.mjs';

function local(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'throughline-fixture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return name => path.join(root, name);
}

const user = content => ({ role: 'user', content });
const assistant = output => ({ role: 'assistant', content: [], usage: { input: 999999, output } });
const words = Array.from({ length: 180 }, (_, i) => `reading${i}`).join(' ');
const opts = { now: 0, tokenInterval: 10, halfLife: 1, limit: 256, maxChars: 32000 };

test('output-token steps account for all assistant messages once and ignore input, tools and elapsed time', t => {
  const dir = local(t)('s');
  const messages = [user('蓝色水壶'), assistant(3), { role: 'toolResult', content: 'tool-secret'.repeat(100) },
    { role: 'system', content: 'system-secret' }, assistant(4),
    { role: 'assistant', synthetic: true, content: 'synthetic-secret', usage: { output: 1000 } }];
  const first = recordTurn(dir, { turnId: 'a', messages }, opts);
  assert.deepEqual(first, { recorded: true, generatedTokens: 7, estimated: false, clock: 'tokens', step: 0 });
  assert.equal(recordTurn(dir, { turnId: 'a', messages }, opts).recorded, false);
  assert.equal(recordTurn(dir, { turnId: 'b', messages: [assistant(3)] }, opts).step, 1);
  assert.equal(recordTurn(dir, { turnId: 'c', messages: [user('new')] }, { ...opts, now: 100 * 86400000 }).step, 1);
  assert.deepEqual(recall(dir, 'tool-secret system-secret synthetic-secret', opts), []);
  const estimated = recordTurn(dir, { turnId: 'estimate', messages: [{ role: 'assistant', content: [
    { type: 'thinking', thinking: 'hidden reasoning' }, { type: 'toolCall', name: 'look', arguments: { privateArg: 'a' } },
  ] }] }, opts);
  assert.equal(estimated.estimated, true);
  assert.ok(estimated.generatedTokens > 0);
  const placeholderUsage = recordTurn(dir, { turnId: 'placeholder', messages: [
    { role: 'assistant', content: 'some generated text', usage: { input: 0, output: 0 } },
  ] }, opts);
  assert.ok(placeholderUsage.estimated && placeholderUsage.generatedTokens > 0);
  assert.deepEqual(recall(dir, 'hidden reasoning privateArg', opts), []);
});

test('fragments, rehearsal and accounting survive repeated opens; unrelated sessions cannot recall them', t => {
  const dir = local(t);
  for (const name of ['practiced', 'passive']) {
    recordTurn(dir(name), { turnId: 'same', messages: [user(words)] }, opts);
    recordTurn(dir(name), { turnId: 'one', messages: [assistant(10)] }, opts);
  }
  const [fragment] = recentFragments(dir('passive'), opts);
  assert.equal(fragment.incomplete, true);
  assert.match(fragment.text, /\[…\]/);
  const cue = fragment.text.match(/reading\d+/)[0];
  const [recalled] = recall(dir('practiced'), cue, opts);
  assert.deepEqual(recalled, fragment);
  assert.deepEqual(recall(dir('unknown'), cue, opts), []);
  assert.equal(fs.existsSync(dir('unknown')), false);
  for (const name of ['practiced', 'passive']) {
    recordTurn(dir(name), { turnId: 'two', messages: [assistant(10)] }, opts);
  }
  // Resetting age protects surviving segments only. A passive read has no effect.
  assert.deepEqual(recentFragments(dir('practiced'), opts)[0], fragment);
  const faded = recentFragments(dir('passive'), opts)[0];
  assert.ok(faded.text.match(/reading\d+/g).length < fragment.text.match(/reading\d+/g).length);
  const lostWord = words.split(' ').find(w => !new Set(fragment.text.match(/reading\d+/g)).has(w));
  assert.deepEqual(recall(dir('practiced'), lostWord, opts), []);
});

test('stable source fingerprints support projection; distinct turns with identical text stay distinct', t => {
  const dir = local(t)('s');
  const repeated = user('复核当前预算。');
  const withBlocks = { ...repeated, content: [{ type: 'text', text: repeated.content }] };
  assert.equal(messageKey(repeated), messageKey(withBlocks));
  assert.notEqual(messageKey(repeated), messageKey({ ...repeated, timestamp: 42 }));
  assert.equal(messageKey({ ...repeated, throughline: true }), undefined);
  for (const turnId of ['a', 'b']) recordTurn(dir, { turnId, messages: [repeated] }, opts);
  const found = recall(dir, '预算', opts);
  assert.equal(found.length, 2);
  assert.notEqual(found[0].sourceId, found[1].sourceId);
  assert.equal(found[0].sourceKey, messageKey(repeated));
  assert.equal(found[1].sourceKey, messageKey(repeated));
});

test('ordinary assistant recollection gets a fresh lifetime without a tool call or restoration of the original', t => {
  const dir = local(t)('natural');
  const original = user(`The kettle beside the bridge was blue. ${words}`);
  recordTurn(dir, { turnId: 'first', messages: [original] }, opts);
  recordTurn(dir, { turnId: 'working', messages: [assistant(10)] }, opts);
  const [faded] = recentFragments(dir, opts);
  assert.ok(faded.incomplete);

  // Only normal turn admission and passive projection occur in this workflow.
  const restatement = { role: 'assistant', usage: { output: 480 }, content: [
    { type: 'thinking', thinking: 'unspoken private reasoning' },
    { type: 'text', text: 'I remember a blue kettle near the bridge.' },
  ] };
  recordTurn(dir, { turnId: 'remembered', messages: [restatement] }, opts);
  const projected = recentFragments(dir, opts);
  assert.equal(projected.length, 1);
  assert.equal(projected[0].text, restatement.content[1].text);
  assert.equal(projected[0].role, 'assistant');
  assert.equal(projected[0].incomplete, false);
  assert.notEqual(projected[0].sourceId, faded.sourceId);
  assert.equal(projected[0].sourceKey, messageKey(restatement));

  const db = new DatabaseSync(path.join(dir, 'working-memory.sqlite'), { readOnly: true });
  try {
    assert.doesNotMatch(db.prepare('SELECT payload FROM snapshot').get().payload, /unspoken private reasoning/);
  } finally { db.close(); }
});

test('passive projection skips verbatim turns before applying row and character limits', t => {
  const dir = local(t)('prefix');
  const earlier = user('Old cue.');
  const verbatim = user('This long recent turn stays verbatim. '.repeat(300));
  recordTurn(dir, { turnId: 'before', messages: [earlier] }, opts);
  recordTurn(dir, { turnId: 'latest', messages: [verbatim] }, opts);
  const small = { ...opts, maxChars: 10, limit: 1 };
  assert.equal(recentFragments(dir, small)[0].sourceKey, messageKey(verbatim));
  const hits = recentFragments(dir, { ...small, excludeKeys: new Set([messageKey(verbatim)]) });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].text, earlier.content);
  const tooSmall = recall(dir, 'verbatim', small);
  assert.ok(tooSmall.every(hit => hit.text.includes('verbatim') && hit.text.length <= small.maxChars));
  assert.deepEqual(recall(dir, 'verbatim', { ...small, maxChars: 2 }), []);
});

test('time mode decays by completed hours without output; a backwards clock never restores materialized loss', t => {
  const dir = local(t)('s');
  const timed = { ...opts, clock: 'time' };
  recordTurn(dir, { turnId: 'origin', messages: [user(words), assistant(10000)] }, timed);
  assert.equal(recentFragments(dir, { ...timed, now: 1000 })[0].text, words);
  const later = { ...timed, now: 3 * 3600000 };
  const preview = recentFragments(dir, later);
  assert.equal(preview[0].incomplete, true);
  assert.equal(recentFragments(dir, timed)[0].text, words);
  assert.equal(recordTurn(dir, { turnId: 'idle', messages: [] }, later).step, 3);
  assert.deepEqual(recentFragments(dir, timed), preview);
});

test('existing token snapshots adopt faster decay and preserve 4096-token epochs and eight-hour time decay', t => {
  const dir = local(t);
  const tokens = dir('tokens');
  const timed = dir('time');
  const seed = { turnId: 'legacy-source', messages: [user(
    'apples pears plums peaches figs dates grapes lemons limes melons oranges cherries berries mangos kiwis bananas',
  )] };
  const legacy = { tokenInterval: 4096, halfLife: 8 };
  recordTurn(tokens, seed, legacy);
  recordTurn(tokens, { turnId: 'before-upgrade', messages: [assistant(8192)] }, legacy);
  const oldView = recentFragments(tokens, { halfLife: 8 });
  // These words survived two epochs with the original v1 defaults and this turn ID.
  const oldWords = 'plums figs dates grapes lemons limes melons oranges berries mangos kiwis bananas'.split(' ');
  assert.deepEqual(oldView[0].text.match(/[a-z]+/g), oldWords);

  const newView = recentFragments(tokens);
  const surviving = newView[0].text.match(/[a-z]+/g);
  assert.ok(surviving.length < oldWords.length);
  assert.deepEqual(surviving, oldWords.filter(word => surviving.includes(word)));
  assert.deepEqual(recentFragments(tokens), newView);
  const nearBoundary = { turnId: 'after-upgrade', messages: [assistant(4095)] };
  assert.equal(recordTurn(tokens, nearBoundary).step, 2);
  assert.equal(recordTurn(tokens, nearBoundary).recorded, false);
  assert.deepEqual(recentFragments(tokens, { halfLife: 8 }), newView);
  assert.equal(recordTurn(tokens, { turnId: 'next-epoch', messages: [assistant(1)] }).step, 3);

  recordTurn(timed, seed, { clock: 'time', now: 0 });
  assert.deepEqual(recentFragments(timed, { clock: 'time', now: 2 * 3600000 }), oldView);
  const afterEightHours = recentFragments(timed, { clock: 'time', now: 8 * 3600000 });
  assert.deepEqual(afterEightHours[0].text.match(/[a-z]+/g), ['dates', 'limes', 'berries', 'kiwis']);
});

test('snapshot fits its byte and row caps; an evicted old turn still has a durable receipt', t => {
  const dir = local(t)('s');
  const small = { ...opts, maxEntries: 2, maxStateBytes: 1500 };
  const oldest = { turnId: 'old', messages: [user('a never-replayed memento'), assistant(10)] };
  recordTurn(dir, oldest, small);
  for (let i = 0; i < 8; i++) recordTurn(dir, { turnId: `new${i}`, messages: [user(words + i)] }, small);
  assert.ok(recentFragments(dir, small).length <= small.maxEntries);
  assert.deepEqual(recall(dir, 'memento', small), []);
  assert.equal(recordTurn(dir, oldest, small).recorded, false);
  assert.deepEqual(recall(dir, 'memento', small), []);
  const db = new DatabaseSync(path.join(dir, 'working-memory.sqlite'), { readOnly: true });
  try {
    assert.ok(Buffer.byteLength(db.prepare('SELECT payload FROM snapshot').get().payload) <= small.maxStateBytes);
    assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get().n, 9);
  } finally { db.close(); }
});

test('failed write rolls back the receipt as well as state', t => {
  const dir = local(t)('s');
  const invalid = { role: 'assistant', content: [{ type: 'toolCall', name: 'bad', arguments: { n: 1n } }] };
  assert.throws(() => recordTurn(dir, { turnId: 'recover', messages: [invalid] }, opts));
  assert.deepEqual(recentFragments(dir, opts), []);
  assert.equal(recordTurn(dir, { turnId: 'recover', messages: [user('restored')] }, opts).recorded, true);
  assert.equal(recall(dir, 'restored', opts)[0].text, 'restored');
});
