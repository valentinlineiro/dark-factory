import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keptKey } from '../src/adapters/ui-key.ts';

const home = () => mkdtempSync(join(tmpdir(), 'ui-key-'));

test('shouldMakeAPrivateKeyOnceAndGiveTheSameOneAfterwards', () => {
  const h = home(), first = keptKey(h);
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(statSync(join(h, 'ui-key')).mode & 0o777, 0o600);
  assert.equal(keptKey(h), first);
});

test('shouldRefuseAKeyOthersCanReadOrThatIsNotAKey', () => {
  const h = home(); keptKey(h);
  chmodSync(join(h, 'ui-key'), 0o644);
  assert.throws(() => keptKey(h), /chmod 600/);
  writeFileSync(join(h, 'ui-key'), 'short\n', { mode: 0o600 }); chmodSync(join(h, 'ui-key'), 0o600);
  assert.throws(() => keptKey(h), /does not hold a key/);
});
