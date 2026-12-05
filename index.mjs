import { createHash } from 'node:crypto';
import path from 'node:path';
import { buildMemorySystemPromptAddition, delegateCompactionToRuntime } from 'openclaw/plugin-sdk/core';
import { assembleContext, estimateMessageTokens } from './assembly.mjs';
import { recall, recentFragments, recordTurn } from './working-memory.mjs';

const toolName = 'throughline_recall';

function toolForSession(context, sessionDirectory, options) {
  const directory = sessionDirectory(context);
  const audience = context.memoryAudience;
  if (!directory || !audience || context.backgroundRun || !context.agentId ||
      audience.agentId !== context.agentId || typeof context.assertInvocationCurrent !== 'function') return null;
  const sameConversation = audience.kind === 'conversation' &&
    audience.sessionKey === context.sessionKey && audience.sessionId === context.sessionId;
  if (!sameConversation && audience.kind !== 'owner-private') return null;

  return {
    name: toolName,
    label: 'Recall · 回想',
    description: 'Find surviving fragments of this conversation by a remembered word or phrase. Fragments may have gaps. 用记得的词句查找本次会话的残存片段，原文可能已有缺失。',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: { query: { type: 'string', minLength: 1, maxLength: 512 } },
      required: ['query'],
    },
    async execute(_toolCallId, { query }) {
      if (typeof query !== 'string' || !query.trim() || query.length > 512) {
        throw new Error('Supply a cue of 1–512 characters / 请输入 1–512 个字符的回想线索');
      }
      context.assertInvocationCurrent();
      context.assertMemoryAudienceCurrent?.();
      // Recall and reinforcement are synchronous inside these invocation guards.
      const fragments = recall(directory, query.trim(), options).map(({ id, role, text, incomplete }) => (
        { id, role, text, incomplete }
      ));
      const text = fragments.length
        ? JSON.stringify({ fragments })
        : 'No matching fragments / 没有匹配的片段';
      return { content: [{ type: 'text', text }], details: { count: fragments.length } };
    },
  };
}

export default function register(api) {
  const options = api.pluginConfig ?? {};
  const allowed = new Set(options.privateSessions ?? []);
  function sessionDirectory({ sessionKey, sessionId }) {
    if (!allowed.has(sessionKey) || typeof sessionKey !== 'string' ||
        typeof sessionId !== 'string' || !sessionId.trim()) return undefined;
    // Neither identifier is a path. A new durable session ID starts a new store.
    const scope = createHash('sha256').update(JSON.stringify([sessionKey, sessionId])).digest('hex');
    return path.join(api.runtime.state.resolveStateDir(), 'throughline', scope);
  }

  api.registerContextEngine('throughline', () => ({
    info: {
      id: 'throughline', name: 'Throughline · 一线相续', version: '0.1.0',
      ownsCompaction: false,
      acceptedHostParams: ['sessionKey', 'runtimeContext', 'runtimeSettings', 'sessionTarget'],
      transcriptSemantics: {
        currentTurnFence: 'before-current-turn-entry-v1',
        turnAdvancementIdempotency: 'atomic-idempotent-v1',
      },
    },
    // The host admits the completed turn in commitTurn. Intermediate tool-loop
    // messages, failed attempts and retried callbacks must not advance its clock.
    async ingest() { return { ingested: false }; },
    async commitTurn(params) {
      const directory = sessionDirectory(params);
      if (!directory) return { status: 'committed' };
      const { recorded } = recordTurn(directory, {
        turnId: params.advancementKey, messages: params.messages,
      }, options);
      return { status: recorded ? 'committed' : 'duplicate' };
    },
    async assemble(params) {
      const directory = sessionDirectory(params);
      const messages = params.messages;
      const addition = buildMemorySystemPromptAddition({
        availableTools: params.availableTools ?? new Set(),
        citationsMode: params.citationsMode, agentSessionKey: params.sessionKey,
      });
      const tokenBudget = params.tokenBudget ?? params.runtimeSettings?.limits?.promptTokenBudget;
      const tail = messages.at(-1);
      // Admitted runs pass a fenced history prefix. Other harnesses may also
      // include a live turn, so only a completed, tool-free reply is droppable.
      const completedReply = tail?.role === 'assistant' && tail.stopReason === 'stop' &&
        !(Array.isArray(tail.content) && tail.content.some(block => block?.type === 'toolCall'));
      const view = directory
        ? assembleContext(messages, tokenBudget, {
          historyBudget: options.historyBudget,
          priorHistoryOnly: completedReply,
          loadFragments: excludeKeys => recentFragments(directory, { ...options, excludeKeys, limit: 256, maxChars: 32000 }),
        })
        : { messages, estimatedTokens: messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0) };
      if (!addition) return view;
      return { ...view, systemPromptAddition: addition,
        estimatedTokens: view.estimatedTokens + Math.ceil(Buffer.byteLength(addition) / 3) };
    },
    compact: delegateCompactionToRuntime,
  }));

  api.registerTool({
    contextVersion: 2,
    create: context => toolForSession(context, sessionDirectory, options),
  }, {
    name: toolName, workspaceAccess: false,
    promptGuidance: 'When an earlier detail is hazy, search with a distinctive cue. Confirm missing details against a saved source. 记不清时，用有辨识度的词句回想，缺失细节可查阅落盘原文。',
  });
}
