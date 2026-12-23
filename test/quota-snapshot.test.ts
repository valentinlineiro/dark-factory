import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readQuota, saveQuota } from '../src/adapters/quota-snapshot.ts';
import type { Window } from '../src/domain/quota.ts';

const week = (left: number): Window => ({ scope: 'all models', window: 'weekly', left, resets: 'Dec 26' });

test('shouldKeepTheLastReadingOfEachToolSeparately', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-q-'));
  assert.deepEqual(readQuota(root), { reserve: null, tools: [] });
  saveQuota(root, 'claude', [week(71)], 20, new Date('2026-12-23T08:00:00Z'));
  saveQuota(root, 'agy', [week(0)], 20);
  saveQuota(root, 'claude', [week(65)], 20, new Date('2026-12-23T09:00:00Z'));
  const view = readQuota(root);
  assert.equal(view.reserve, 20);
  assert.deepEqual(view.tools.map((t) => [t.tool, t.windows[0]!.left]), [['agy', 0], ['claude', 65]]);
  assert.equal(view.tools[1]!.at, '2026-12-23T09:00:00.000Z');
});

test('shouldSkipAReadingThatCannotBeParsedWhenServingTheLastOnes', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-q-'));
  saveQuota(root, 'claude', [week(71)], 20);
  mkdirSync(join(root, 'records/quota'), { recursive: true });
  writeFileSync(join(root, 'records/quota/agy.json'), '{"tool":');
  assert.deepEqual(readQuota(root).tools.map((t) => t.tool), ['claude']);
});

test('shouldKeepWhenTheSignInEndsWithTheReadingAndDropItWhenTheNextReadingHasNone', () => {
  const root = mkdtempSync(join(tmpdir(), 'df-q-'));
  saveQuota(root, 'claude', [week(71)], 20, new Date(), { from: '2026-12-26', to: '2026-12-29' });
  assert.deepEqual(readQuota(root).tools[0]!.signIn, { from: '2026-12-26', to: '2026-12-29' });
  saveQuota(root, 'claude', [week(70)], 20, new Date(), null); // signed in again: the warning is gone from the tool's output
  assert.equal(readQuota(root).tools[0]!.signIn, undefined);
});
