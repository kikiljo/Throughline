import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { estTokens } from './state.mjs';

const HOUR = 3600000;
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const hash = value => createHash('sha256').update(value).digest('hex');
const bounded = (value, fallback, min, max) => Number.isSafeInteger(value)
  ? Math.min(max, Math.max(min, value)) : fallback;

function options(opts) {
  const clock = opts.clock === 'time' ? 'time' : 'tokens';
  const defaultHalfLife = clock === 'time' ? 8 : 0.75;
  return {
    clock,
    now: Number.isFinite(opts.now) ? opts.now : Date.now(),
    tokenInterval: bounded(opts.tokenInterval, 4096, 1, 100000000),
    halfLife: Number.isFinite(opts.halfLife) && opts.halfLife > 0
      ? Math.min(10000, opts.halfLife) : defaultHalfLife,
    maxEntries: bounded(opts.maxEntries, 256, 1, 4096),
    maxStateBytes: bounded(opts.maxStateBytes, 1048576, 512, 64 * 1048576),
    limit: bounded(opts.limit, 3, 0, 4096),
    maxChars: bounded(opts.maxChars, 2400, 0, 1048576),
  };
}

function synthetic(message) {
  return message?.synthetic || message?.throughline || message?.details?.throughline ||
    message?.model === 'delivery-mirror';
}

function dialogueText(message) {
  if (!['user', 'assistant'].includes(message?.role) || synthetic(message)) return '';
  const content = message.content;
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '';
  const trimmed = text.trim();
  return ['NO_REPLY', 'HEARTBEAT_OK'].includes(trimmed) ? '' : trimmed;
}

function keyForText(message, text) {
  return hash(JSON.stringify([message.role, message.timestamp ?? null, text]));
}

export function messageKey(message) {
  const text = dialogueText(message);
  return text ? keyForText(message, text) : undefined;
}

function outputUsage(message) {
  if (message?.role !== 'assistant' || synthetic(message)) return { count: 0, estimated: false };
  const usage = message.usage ?? {};
  const measured = [usage.output, usage.outputTokens, usage.output_tokens, usage.completion_tokens]
    .find(value => Number.isSafeInteger(value) && value >= 0);
  if (measured > 0) return { count: measured, estimated: false };
  // Some providers initialize usage fields to zero even when an assistant
  // message contains generated output. Use the same marked fallback there.
  const content = message.content;
  const blocks = Array.isArray(content) ? content : [];
  let generated = typeof content === 'string' ? content : '';
  for (const b of blocks) {
    if (b?.type === 'text') generated += b.text ?? '';
    if (b?.type === 'thinking') generated += b.thinking ?? '';
    if (b?.type === 'toolCall') generated += (b.name ?? '') + JSON.stringify(b.arguments ?? {});
  }
  return { count: generated ? estTokens(generated) : 0, estimated: Boolean(generated) };
}

// Keep the turn receipt and all its side effects in the same SQLite transaction.
// Receipts contain only hashes and survive eviction of every associated fragment.
function withState(dir, cfg, { write, create = false }, action) {
  const file = path.join(dir, 'working-memory.sqlite');
  if (!create && !fs.existsSync(file)) return [];
  if (create) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.closeSync(fs.openSync(file, 'a', 0o600));
  }
  const db = new DatabaseSync(file, { readOnly: !write });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (write) db.exec('PRAGMA synchronous = FULL');
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    if (create) db.exec(`CREATE TABLE IF NOT EXISTS receipts (id BLOB PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL)`);
    // A process may have stopped immediately after creating the database file.
    if (!create && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='snapshot'").get()) {
      db.exec('COMMIT');
      return [];
    }
    const stored = db.prepare('SELECT payload FROM snapshot WHERE id=1').get();
    const state = stored ? JSON.parse(stored.payload) : {
      v: 1, clock: cfg.clock, hour: Math.floor(cfg.now / HOUR), step: 0, carry: 0, rows: [],
      outputUsage: { reported: 0, estimated: 0 },
    };
    if (state.v !== 1) throw new Error('Unsupported Throughline working-memory version');
    const { result, changed } = action(db, state);
    if (changed && write) {
      const payload = boundedSnapshot(state, cfg);
      db.prepare('INSERT OR REPLACE INTO snapshot (id, payload) VALUES (1, ?)').run(payload);
    }
    db.exec('COMMIT');
    return result;
  } finally {
    // Closing an uncommitted transaction also rolls back its receipt.
    db.close();
  }
}

function advanceClock(state, count, cfg) {
  const hour = Math.floor(cfg.now / HOUR);
  if (state.clock !== cfg.clock) {
    state.clock = cfg.clock;
    state.hour = hour;
    state.carry = 0;
  }
  if (cfg.clock === 'time') {
    state.step += Math.max(0, hour - state.hour);
    state.hour = Math.max(state.hour, hour);
  } else {
    const total = state.carry + count;
    state.step += Math.floor(total / cfg.tokenInterval);
    state.carry = total % cfg.tokenInterval;
  }
  for (const row of state.rows) {
    const age = state.step - row.anchor;
    const survival = Math.pow(0.5, age / (cfg.halfLife * row.strength));
    if (age > 0) row.parts = row.parts.filter(([index]) => rank(row.id, index) < survival);
  }
  state.rows = state.rows.filter(row => row.parts.length > 0);
}

// A segment's fractional rank is stable across restarts. Derive it from the
// source hash and index so the state need not persist a random float per word.
function rank(id, index) {
  let x = (Number.parseInt(id.slice(0, 8), 16) + Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function makeRow(message, text, receipt, position, step, byteCap) {
  const maxChars = Math.min(16384, byteCap);
  const prefix = text.slice(0, maxChars).replace(/[\uD800-\uDBFF]$/u, '');
  const parts = [];
  for (const { segment, isWordLike } of segmenter.segment(prefix)) {
    if (!isWordLike && parts.length) parts.at(-1)[1] += segment;
    else parts.push([parts.length, segment]);
  }
  return {
    id: hash(`${receipt}/${position}`), sourceKey: keyForText(message, text), role: message.role,
    parts, total: parts.length, truncated: prefix.length < text.length,
    anchor: step, strength: 1, lastRecall: -1,
  };
}

function boundedSnapshot(state, cfg) {
  // When space is tight, prefer recently admitted or recalled fragments. Break
  // ties by recency of admission and keep the survivors in transcript order.
  const byPriority = state.rows.map((row, index) => ({ row, index })).reverse()
    .sort((a, b) => b.row.anchor - a.row.anchor || b.row.strength - a.row.strength);
  const kept = [];
  let bytes = Buffer.byteLength(JSON.stringify({ ...state, rows: [] }));
  for (const item of byPriority) {
    if (kept.length >= cfg.maxEntries) break;
    const room = cfg.maxStateBytes - bytes - Number(kept.length > 0);
    let size = Buffer.byteLength(JSON.stringify(item.row));
    if (size > room && kept.length) continue;
    while (size > room && item.row.parts.length) {
      item.row.truncated = true;
      item.row.parts.length = Math.min(item.row.parts.length - 1,
        Math.floor(item.row.parts.length * Math.max(0, room) / size));
      size = Buffer.byteLength(JSON.stringify(item.row));
    }
    if (!item.row.parts.length) continue;
    bytes += size + Number(kept.length > 0);
    kept.push(item);
  }
  state.rows = kept.sort((a, b) => a.index - b.index).map(item => item.row);
  return JSON.stringify(state);
}

export function recordTurn(dir, { turnId, messages }, opts = {}) {
  if (typeof turnId !== 'string' || !turnId || !Array.isArray(messages)) {
    throw new TypeError('Recording requires a stable turnId and a message array');
  }
  const cfg = options(opts);
  const receipt = hash(turnId);
  return withState(dir, cfg, { write: true, create: true }, (db, state) => {
    const inserted = db.prepare('INSERT OR IGNORE INTO receipts (id) VALUES (?)').run(Buffer.from(receipt, 'hex'));
    const result = { recorded: false, generatedTokens: 0, estimated: false, clock: state.clock, step: state.step };
    if (!inserted.changes) return { result, changed: false };
    state.outputUsage ??= { reported: 0, estimated: 0 };
    for (const message of messages) {
      const usage = outputUsage(message);
      result.generatedTokens += usage.count;
      result.estimated ||= usage.estimated;
      state.outputUsage[usage.estimated ? 'estimated' : 'reported'] += usage.count;
    }
    advanceClock(state, result.generatedTokens, cfg);
    for (const [index, message] of messages.entries()) {
      const text = dialogueText(message);
      if (text) state.rows.push(makeRow(message, text, receipt, index, state.step, cfg.maxStateBytes));
    }
    return { result: { ...result, recorded: true, clock: state.clock, step: state.step }, changed: true };
  });
}

function terms(text) {
  return new Set(Array.from(segmenter.segment(text.normalize('NFKC').toLowerCase()))
    .filter(part => part.isWordLike).map(part => part.segment));
}

function render(row) {
  const segments = [];
  let previous = -1;
  for (const [index, text] of row.parts) {
    if (index !== previous + 1) segments.push(' […] ');
    segments.push(text);
    previous = index;
  }
  if (row.truncated || previous !== row.total - 1) segments.push(' […]');
  return segments.join('').trim();
}

export function snippet(text, budget, cue) {
  if (text.length <= budget) return text;
  // The budget is in UTF-16 code units. Clip at whole word / emoji boundaries
  // and reserve space for visible ellipses indicating clipped edges.
  const room = budget - 2;
  const words = Array.from(segmenter.segment(text)).filter(({ segment, isWordLike }) =>
    isWordLike || /\p{Extended_Pictographic}/u.test(segment));
  const target = words.findIndex(({ segment }) => segment.length <= room &&
    (!cue || segment.normalize('NFKC').toLowerCase() === cue));
  if (target < 0) return '';
  let first = target;
  const context = Math.min(room - words[target].segment.length, Math.floor(room / 3));
  while (first > 0 && words[target].index - words[first - 1].index <= context) first--;
  const start = words[first].index;
  let end = words[target].index + words[target].segment.length;
  for (let i = target + 1; i < words.length; i++) {
    const next = words[i].index + words[i].segment.length;
    if (next - start > room) break;
    end = next;
  }
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

function fragments(dir, query, opts) {
  const cfg = options(opts);
  const active = query !== undefined;
  const cues = active ? terms(query.slice(0, 2048)) : undefined;
  if (cues?.size === 0 || !cfg.limit || !cfg.maxChars) return [];
  return withState(dir, cfg, { write: active }, (_db, state) => {
    advanceClock(state, 0, cfg);
    const candidates = [];
    for (const row of [...state.rows].reverse()) {
      if (!active && opts.excludeKeys?.has(row.sourceKey)) continue;
      const text = render(row);
      const words = active ? terms(text) : null;
      const matches = active ? Array.from(cues).filter(term => words.has(term)) : [];
      if (!active || matches.length) candidates.push({ row, text, matches });
    }
    if (active) candidates.sort((a, b) => b.matches.length - a.matches.length ||
      b.row.anchor - a.row.anchor || b.row.strength - a.row.strength);
    const result = [];
    let budget = cfg.maxChars;
    for (const { row, text, matches } of candidates) {
      if (!budget || result.length === cfg.limit) break;
      const excerpt = snippet(text, budget, matches[0]);
      if (!excerpt) continue;
      const incomplete = row.truncated || row.parts.length < row.total || excerpt !== text;
      result.push({ id: row.id, sourceId: row.id, sourceKey: row.sourceKey, role: row.role, text: excerpt, incomplete });
      budget -= excerpt.length;
      if (active) {
        row.anchor = state.step;
        if (row.lastRecall !== state.step) row.strength = Math.min(8, row.strength + 1);
        row.lastRecall = state.step;
      }
    }
    return { result, changed: active };
  });
}

export function recall(dir, query, opts = {}) {
  return typeof query === 'string' ? fragments(dir, query, opts) : [];
}

export function recentFragments(dir, opts = {}) {
  return fragments(dir, undefined, opts);
}
