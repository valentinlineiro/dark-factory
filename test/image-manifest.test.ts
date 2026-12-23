import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readManifest, writeManifest } from '../src/adapters/image-manifest.ts';

test('shouldReadBackWhatWasRecordedAndNothingWhenItIsMissingOrNotARecord', () => {
  const home = mkdtempSync(join(tmpdir(), 'df-img-'));
  assert.equal(readManifest(home), null);
  writeManifest(home, { release: 'v0.1.2', layers: 'abc', tools: ['claude', 'opencode'] });
  assert.deepEqual(readManifest(home), { release: 'v0.1.2', layers: 'abc', tools: ['claude', 'opencode'] });
  writeManifest(home, { release: null, layers: '', tools: [] });
  assert.equal(readManifest(home)?.release, null);
  mkdirSync(join(home, 'records'), { recursive: true });
  writeFileSync(join(home, 'records/image.json'), '{"tools":"claude"}');
  assert.equal(readManifest(home), null);
});
