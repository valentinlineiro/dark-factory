import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecastView } from '../src/application/forecast-view.ts';
import type { QuotaView } from '../src/application/sheet-types.ts';

const roles = { definer: [{ tool: 'claude', model: 'claude-sonnet-5-5' }], builder: [{ tool: 'opencode', model: 'opencode/x' }] };
const reading = (left: number, at = '2026-12-23T10:00:00Z'): QuotaView => ({ reserve: 20, tools: [{ tool: 'claude', at,
  windows: [{ scope: 'all models', window: 'weekly', left, resets: null }, { scope: 'all models', window: 'five-hour', left: 90, resets: null }] }] });
const data = (quota: QuotaView) => ({ roles, costs: [], quota, free: (tool: string) => tool === 'opencode' });

test('shouldSayTheRunFitsWhenTheWeekCoversItAndKeepsTheReserve', () => {
  const view = forecastView(data(reading(65)), 12);
  assert.deepEqual([view.fits, view.lines, view.readAt], [true, [], '2026-12-23T10:00:00Z']);
});

test('shouldSayWhyWhenTheWeekWouldDropBelowTheReserve', () => {
  const view = forecastView(data(reading(30)), 12);
  assert.equal(view.fits, false);
  assert.match(view.lines.join('\n'), /definer: no tool fits the quota[\s\S]*claude claude-sonnet-5-5: all models weekly 30% left/);
});

test('shouldNeverLetARunThroughWhenAToolHasNoKeptReading', () => {
  const view = forecastView(data({ reserve: 20, tools: [] }), 1);
  assert.equal(view.fits, false);
  assert.match(view.lines.join('\n'), /claude: quota unreadable/);
  assert.equal(view.readAt, null);
});

test('shouldReportTheOldestReadingWhenSeveralToolsWereRead', () => {
  const two = { reserve: 20, tools: [...reading(65, '2026-12-23T12:00:00Z').tools, { ...reading(65).tools[0]!, tool: 'agy', at: '2026-12-23T08:00:00Z' }] };
  const both = { roles: { ...roles, judge: [{ tool: 'agy', model: 'gemini' }] }, costs: [], quota: two, free: (t: string) => t === 'opencode' };
  assert.equal(forecastView(both, 1).readAt, '2026-12-23T08:00:00Z');
});
