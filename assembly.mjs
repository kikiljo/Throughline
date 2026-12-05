import { messageKey, snippet } from './working-memory.mjs';

const DEFAULT_HISTORY_BUDGET = 16_384;
const VERBATIM_TURNS = 4;

// This is a local estimate of message payloads. OpenClaw counts the entire
// outgoing request (including its own prompt and tools) at admission.
export function estimateMessageTokens(message) {
  return 8 + Math.ceil(Buffer.byteLength(JSON.stringify(message), 'utf8') / 2);
}

function historyLimit(tokenBudget, configuredBudget) {
  const maximum = Number.isSafeInteger(configuredBudget) && configuredBudget > 0
    ? configuredBudget : DEFAULT_HISTORY_BUDGET;
  return Number.isFinite(tokenBudget)
    ? Math.min(maximum, Math.max(0, Math.floor(tokenBudget * 0.75)))
    : maximum;
}

function excerptMessage(excerpts, timestamp) {
  // Keep historical content in a low-privilege carrier. Never turn an old
  // assistant fragment into a tool call, or replay a partial user instruction.
  const records = excerpts.map(({ id, role, text, incomplete }) => ({
    source: id, role, incomplete, text,
  }));
  return {
    role: 'user',
    content: 'Throughline · 一线相续 | Earlier conversation excerpts / 早先对话片段\n' +
      'Quoted history. Gaps may change meaning. / 引文可能有缺口，请核对关键细节。\n' +
      JSON.stringify(records),
    timestamp: Number.isFinite(timestamp) ? timestamp : 0,
    throughline: true,
  };
}

// Keep whole user turns. In particular, a call and its tool results must cross
// the projection boundary together. Privileged instructions keep their order.
export function assembleContext(messages, tokenBudget, options = {}) {
  const limit = historyLimit(tokenBudget, options.historyBudget);
  const selected = [];
  const turns = [];
  let used = 0;
  for (const [index, message] of messages.entries()) {
    const item = { index, message };
    if (message.role === 'system' || message.role === 'developer') {
      selected.push(item);
      used += estimateMessageTokens(message);
      continue;
    }
    if (!turns.length || message.role === 'user') turns.push([]);
    turns.at(-1).push(item);
  }

  let firstKept = turns.length;
  while (firstKept > 0 && turns.length - firstKept < VERBATIM_TURNS) {
    const turn = turns[firstKept - 1];
    const cost = turn.reduce((sum, { message }) => sum + estimateMessageTokens(message), 0);
    // In an unfenced transcript the last turn can still be live. An oversized
    // live turn must reach the host's normal overflow path intact.
    const active = firstKept === turns.length && !options.priorHistoryOnly;
    if (!active && used + cost > limit) break;
    for (const item of turn) selected.push(item);
    used += cost;
    firstKept--;
  }

  // Match stored excerpts against this transcript prefix. A reset, alternate
  // branch or tool-only message must never reappear through passive projection.
  if (firstKept > 0 && used < limit) {
    // A large recent turn may fill the entire excerpt allowance by itself.
    // Give that allowance only to records missing from the verbatim tail.
    const verbatimKeys = new Set(selected.map(({ message }) => messageKey(message)).filter(Boolean));
    const fragments = options.loadFragments?.(verbatimKeys) ?? options.fragments ?? [];
    const byKey = new Map(fragments.filter(row => !verbatimKeys.has(row.sourceKey))
      .map(row => [row.sourceKey, row]));
    const excerpts = [];
    let carrier;
    for (let i = firstKept - 1; i >= 0 && byKey.size; i--) {
      const turn = turns[i];
      for (let j = turn.length - 1; j >= 0 && byKey.size; j--) {
        const { index, message } = turn[j];
        const key = messageKey(message);
        let fragment = byKey.get(key);
        if (!fragment) continue;
        byKey.delete(key);
        let candidate = excerptMessage([fragment, ...excerpts], message.timestamp);
        let cost = estimateMessageTokens(candidate);
        if (used + cost > limit) {
          // Keep a cue even when the original excerpt would crowd out the
          // entire older conversation. Account for provenance and quoting.
          const empty = { ...fragment, text: '', incomplete: true };
          const overhead = estimateMessageTokens(excerptMessage([empty, ...excerpts], message.timestamp));
          const room = limit - used - overhead;
          if (room < 2) continue;
          const chars = Math.floor(fragment.text.length * room / Math.max(1, cost - overhead));
          const text = snippet(fragment.text, Math.min(chars, fragment.text.length - 1));
          if (!text) continue;
          fragment = { ...fragment, text, incomplete: true };
          candidate = excerptMessage([fragment, ...excerpts], message.timestamp);
          cost = estimateMessageTokens(candidate);
        }
        if (used + cost > limit) continue;
        excerpts.unshift(fragment);
        carrier = { index, message: candidate, cost };
      }
    }
    if (carrier) {
      selected.push(carrier);
      used += carrier.cost;
    }
  }
  selected.sort((a, b) => a.index - b.index);
  return { messages: selected.map(item => item.message), estimatedTokens: used };
}
