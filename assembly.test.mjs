import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleContext, estimateMessageTokens } from './assembly.mjs';
import { messageKey } from './working-memory.mjs';

const user = (content, timestamp) => ({ role: 'user', content, timestamp });
const assistant = (content, timestamp) => ({ role: 'assistant', content, timestamp });

test('assembly carries only surviving evidence from this branch and keeps four exact turns', () => {
  const history = [user('Only release E17 to staging.', 1), assistant('Wait for sign-off.', 2)];
  for (let i = 1; i <= 4; i++) history.push(user('Work item ' + i, 2 * i + 1), assistant('Done.', 2 * i + 2));
  const fragments = [{
    sourceKey: messageKey(history[0]), id: 'turn-a', role: 'user', text: 'E17 […] staging.', incomplete: true,
  }, {
    sourceKey: messageKey(user('another branch', 0)), id: 'other', role: 'user', text: 'another branch', incomplete: false,
  }];
  const result = assembleContext(history, 2000, { fragments });
  assert.deepEqual(result.messages.slice(1), history.slice(2));
  assert.ok(result.messages[0].throughline);
  assert.match(result.messages[0].content, /E17 \[…\] staging/);
  assert.doesNotMatch(result.messages[0].content, /another branch|Only release|sign-off/);
  assert.equal(messageKey(result.messages[0]), undefined);
  assert.equal(result.estimatedTokens, result.messages.reduce((n, m) => n + estimateMessageTokens(m), 0));
  assert.deepEqual(assembleContext(history, 2000, { fragments }), result);
});

test('retain privileged messages and a complete active tool chain, including when it alone exceeds budget', () => {
  const system = { role: 'system', content: 'session instructions' };
  const developer = { role: 'developer', content: 'active policy' };
  const history = [system, user('Previous task', 5), assistant('Previous answer', 6), developer];
  const turn = [
    user('Look up the status', 7),
    assistant([{ type: 'toolCall', id: 'c1', name: 'read', arguments: {} }], 8),
    { role: 'toolResult', toolCallId: 'c1', toolName: 'read', content: [{ type: 'text', text: 'x'.repeat(4096) }] },
  ];
  const result = assembleContext([...history, ...turn], 100);
  assert.deepEqual(result.messages, [system, developer, ...turn]);
  assert.ok(result.estimatedTokens > 100);
  assert.deepEqual(assembleContext(history, 0, { priorHistoryOnly: true }).messages, [system, developer]);
});

test('an older exchange can leave a small visible cue when its full excerpt exceeds the budget', () => {
  const older = user('Cedar rollout and sign-off. '.repeat(120), 1);
  const latest = Array.from({length: 4}, (_, i) => user('Next ' + i, i + 2));
  const result = assembleContext([older, ...latest], 600, {
    loadFragments(excludeKeys) {
      assert.equal(excludeKeys.size, 4);
      assert.ok(!excludeKeys.has(messageKey(older)));
      return [{ id: 'c', role: 'user', sourceKey: messageKey(older), text: older.content, incomplete: false }];
    },
  });
  assert.deepEqual(result.messages.slice(1), latest);
  assert.match(result.messages[0].content, /Cedar rollout/);
  assert.match(result.messages[0].content, /"incomplete":true/);
  assert.ok(result.estimatedTokens <= 450);
});

test('a growing transcript stays within each configured request budget for bounded active turns', () => {
  const history = [];
  const fragments = [];
  const budget = 1200;
  for (let i = 1; i <= 250; i++) {
    const request = user('Task ' + i + ': update the checklist.', i * 2);
    history.push(request, assistant('Item ' + i + ' is signed off.', i * 2 + 1));
    fragments.push({ sourceKey: messageKey(request), id: String(i), role: 'user', text: 'Task […] checklist.', incomplete: true });
    const result = assembleContext(history, budget, { historyBudget: 850, fragments });
    assert.ok(result.estimatedTokens <= Math.min(850, budget * 0.75));
    assert.deepEqual(result.messages.slice(-2), history.slice(-2));
  }
  assert.ok(history.reduce((n, m) => n + estimateMessageTokens(m), 0) > 10 * budget);
});
