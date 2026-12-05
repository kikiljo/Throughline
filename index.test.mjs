import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// OpenClaw supplies these two SDK functions when loading an installed plugin.
// Keep local integration tests offline while exercising the package entry itself.
const sdk = `
  export function buildMemorySystemPromptAddition({availableTools}) {
    return availableTools.has('memory_search') ? 'host memory instructions' : '';
  }
  export function delegateCompactionToRuntime(params) {
    return Promise.resolve({ok: true, compacted: true, reason: params.reason});
  }`;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'openclaw/plugin-sdk/core') {
      return { url: 'data:text/javascript,' + encodeURIComponent(sdk), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: register } = await import('./index.mjs');
hooks.deregister();

const scope = { sessionKey: 'agent:demo:direct:example', sessionId: 'incarnation-a' };
const user = { role: 'user', content: 'Meet me by the blue sundial.', timestamp: 1700000000000 };
const assistant = {
  role: 'assistant', content: [{ type: 'text', text: 'I will bring a map.' }],
  usage: { input: 180, output: 8 }, timestamp: 1700000001000,
};

function install(root, config = {}) {
  let engine, toolFactory;
  register({
    pluginConfig: config,
    runtime: { state: { resolveStateDir: () => root } },
    registerContextEngine(name, factory) {
      assert.equal(name, 'throughline');
      engine = factory();
    },
    registerTool(descriptor, options) {
      assert.equal(descriptor.contextVersion, 2);
      assert.equal(options.name, 'throughline_recall');
      toolFactory = descriptor.create;
    },
  });
  return { engine, toolFactory };
}

function temporaryRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'throughline-integration-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  return root;
}

function toolContext(overrides) {
  return {
    ...scope, agentId: 'demo', memoryAudience: { kind: 'conversation', agentId: 'demo', ...scope },
    assertInvocationCurrent() {}, assertMemoryAudienceCurrent() {}, ...overrides,
  };
}

test('unlisted and unidentified sessions pass through without creating memory', async t => {
  const root = temporaryRoot(t);
  for (const config of [{}, { privateSessions: [scope.sessionKey + ':other'] }]) {
    const { engine, toolFactory } = install(root, config);
    const messages = [user, assistant];
    const params = { ...scope, advancementKey: 'turn', messages, tokenBudget: 1 };
    assert.equal((await engine.assemble(params)).messages, messages);
    await engine.commitTurn(params);
    assert.equal(toolFactory(toolContext()), null);
    assert.equal((await engine.compact({ ...scope, reason: 'manual' })).reason, 'manual');
  }
  const { engine, toolFactory } = install(root, { privateSessions: [scope.sessionKey] });
  await engine.commitTurn({ sessionKey: scope.sessionKey, advancementKey: 'turn', messages: [user] });
  assert.equal(toolFactory(toolContext({ sessionId: undefined })), null);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('accepted turns survive reload and only the original conversation can recall them', async t => {
  const root = temporaryRoot(t);
  const options = { privateSessions: [scope.sessionKey] };
  const { engine } = install(root, options);
  const turn = { ...scope, advancementKey: 'turn-1', messages: [user, assistant] };
  assert.deepEqual(await engine.ingest({ ...scope, message: assistant }), { ingested: false });
  assert.equal((await engine.commitTurn(turn)).status, 'committed');
  const restarted = install(root, options);
  assert.equal((await restarted.engine.commitTurn(turn)).status, 'duplicate');

  const tool = restarted.toolFactory(toolContext());
  const result = await tool.execute('call-1', { query: 'sundial' });
  const [hit] = JSON.parse(result.content[0].text).fragments;
  assert.equal(hit.role, 'user');
  assert.match(hit.text, /blue sundial/);
  assert.ok(hit.id);

  const nextScope = { ...scope, sessionId: 'incarnation-b' };
  const other = restarted.toolFactory(toolContext({ ...nextScope,
    memoryAudience: { kind: 'conversation', agentId: 'demo', ...nextScope } }));
  assert.equal((await other.execute('call-2', { query: 'sundial' })).details.count, 0);
  assert.equal(restarted.toolFactory(toolContext(nextScope)), null);
  assert.equal(restarted.toolFactory(toolContext({ memoryAudience: undefined })), null);
  const privateContext = toolContext({ memoryAudience: { kind: 'owner-private', agentId: 'demo' } });
  assert.ok(restarted.toolFactory(privateContext));
  assert.equal(restarted.toolFactory({ ...privateContext, agentId: 'other' }), null);
  assert.equal(restarted.toolFactory(toolContext({ backgroundRun: { sourceSessionKey: scope.sessionKey } })), null);
  const revoked = restarted.toolFactory(toolContext({ assertInvocationCurrent() { throw Error('expired'); } }));
  await assert.rejects(revoked.execute('expired', { query: 'sundial' }), /expired/);

  const view = await restarted.engine.assemble({ ...scope, tokenBudget: 2048,
    messages: [user, assistant], availableTools: new Set(['memory_search']) });
  assert.equal(view.systemPromptAddition, 'host memory instructions');
  assert.deepEqual(view.messages.slice(-2), [user, assistant]);
  assert.equal(engine.info.ownsCompaction, false);
});

test('tight budgets trim a completed reply but preserve pending tool continuations', async t => {
  const { engine } = install(temporaryRoot(t), { privateSessions: [scope.sessionKey] });
  const finished = { ...assistant, stopReason: 'stop' };
  const params = { ...scope, messages: [user, finished], runtimeSettings: { limits: { promptTokenBudget: 0 } } };
  assert.deepEqual((await engine.assemble(params)).messages, []);
  const pending = { ...assistant, stopReason: 'toolUse', content: [
    { type: 'toolCall', id: 'map', name: 'lookup', arguments: {} },
  ] };
  const messages = [user, pending, { role: 'toolResult', toolCallId: 'map', content: 'Map data' }];
  assert.deepEqual((await engine.assemble({ ...params, messages })).messages, messages);
});
