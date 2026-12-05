// Offline synthetic calibration. Run from a source checkout with node bench-decay.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assembleContext } from './assembly.mjs';
import { recordTurn, recentFragments } from './working-memory.mjs';

const measuredTurns = 64;
const warmupOutput = 98_304;
const vocabulary = 'draft plan steps budget checks review local changes test deploy fixed tasks trace scope '.repeat(2);

function textOfLength(bytes, offset) {
  const shift = offset % vocabulary.length;
  const rotated = vocabulary.slice(shift) + vocabulary.slice(0, shift);
  return rotated.repeat(Math.ceil(bytes / rotated.length)).slice(0, bytes).trim();
}

function turnMessages(index, output, ratio) {
  // r measures ingested text in the assembly estimator's units (2 UTF-8 bytes),
  // divided by reported output tokens. Trimming the ASCII text changes r slightly.
  const bytes = Math.round(2 * output * ratio);
  const userBytes = Math.round(bytes / 5);
  return [
    { role: 'user', timestamp: 2 * index, content: textOfLength(userBytes, 3 * index) },
    { role: 'assistant', timestamp: 2 * index + 1, content: textOfLength(bytes - userBytes, 5 * index + 1),
      usage: { output }, stopReason: 'stop' },
  ];
}

function measureAssembly(dir, options, history) {
  let survivors = [];
  const view = assembleContext(history, undefined, {
    priorHistoryOnly: true,
    loadFragments(excludeKeys) {
      // Both reads exclude the verbatim tail. The second uses the adapter's
      // production limits. The first is wide enough to read this whole fixture.
      survivors = recentFragments(dir, { ...options, excludeKeys, limit: 4096, maxChars: 1048576 });
      return recentFragments(dir, { ...options, excludeKeys, limit: 256, maxChars: 32000 });
    },
  });
  const quote = view.messages.find(message => message.throughline);
  const records = quote ? JSON.parse(quote.content.slice(quote.content.indexOf('\n[') + 1)) : [];
  const carried = new Map(records.map(row => [row.source, row.text]));
  const cut = survivors.some(row => carried.get(row.id) !== row.text);
  const full = assembleContext(history, undefined, {
    priorHistoryOnly: true, historyBudget: Number.MAX_SAFE_INTEGER, fragments: survivors,
  });
  return { cut, demand: full.estimatedTokens, sent: view.estimatedTokens };
}

function snapshotReader(dir) {
  const db = new DatabaseSync(path.join(dir, 'working-memory.sqlite'), { readOnly: true });
  return { db, query: db.prepare('SELECT payload FROM snapshot WHERE id = 1') };
}

function run(name, options, ratio = 1, output = 512) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'throughline-calibration-'));
  const shadow = fs.mkdtempSync(path.join(os.tmpdir(), 'throughline-calibration-'));
  const relaxed = { ...options, maxEntries: 4096, maxStateBytes: 64 * 1024 * 1024 };
  const warmup = warmupOutput / output;
  const history = [];
  const readers = [];
  let cut = 0, storageAffected = 0, peakDemand = 0, peakSent = 0;
  try {
    for (let index = 1; index <= warmup + measuredTurns; index++) {
      const messages = turnMessages(index, output, ratio);
      history.push(...messages);
      const turn = { turnId: 'bench-' + index, messages };
      recordTurn(dir, turn, options);
      recordTurn(shadow, turn, relaxed);
      if (index <= warmup) continue;
      if (!readers.length) readers.push(snapshotReader(dir), snapshotReader(shadow));
      // A different snapshot means capacity policy still affects this request.
      // This can include an eviction on an earlier turn.
      if (readers[0].query.get().payload !== readers[1].query.get().payload) storageAffected++;
      const sample = measureAssembly(dir, options, history);
      if (sample.cut) cut++;
      peakDemand = Math.max(peakDemand, sample.demand);
      peakSent = Math.max(peakSent, sample.sent);
    }
  } finally {
    for (const { db } of readers) db.close();
    for (const created of [dir, shadow]) {
      fs.rmSync(path.join(created, 'working-memory.sqlite'), { force: true });
      fs.rmdirSync(created);
    }
  }
  return { profile: name, r: ratio, output, warmup, measured: measuredTurns, cut, storageAffected, peakDemand, peakSent };
}

console.table([
  run('Previous defaults', { now: 0, tokenInterval: 4096, halfLife: 8 }),
  run('About 7k half-life', { now: 0, tokenInterval: 4096, halfLife: 1.7 }),
  run('Current defaults', { now: 0 }),
  run('Double text intake', { now: 0 }, 2),
  run('Short turns', { now: 0 }, 1, 128),
]);
