import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedState, advanceState, previewState, readState } from './state.mjs';

test('default deny; admitted text fades persistently without an archive', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afterglow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = Date.UTC(2026, 0, 1);
  const row = {id:'example-1', session:'demo:local', role:'user',
    ts:new Date(now).toISOString(), text:'The blue kettle is on the table. '.repeat(100)};
  assert.throws(() => seedState(dir, [row], now), /Refusing empty/);

  fs.writeFileSync(path.join(dir,'control.json'),JSON.stringify({private_sessions:['demo:local']}));
  seedState(dir, [row], now);
  assert.equal(advanceState(dir,[row],now).length,1);
  const later = now + 7*24*3600000;
  const before = readState(dir);
  const preview = previewState(dir,later);
  assert.deepEqual(readState(dir),before);
  assert.ok((preview[0]?.text.length ?? 0) < row.text.trim().length);
  assert.deepEqual(advanceState(dir,[],later),preview);
  assert.deepEqual(previewState(dir,later),preview);
});
