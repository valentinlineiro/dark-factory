// What the agent image holds, recorded when it is made final, so `doctor` reads a file instead of starting a container per tool.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Manifest } from '../application/check.ts';

const file = (home: string) => join(home, 'records/image.json');

export function writeManifest(home: string, manifest: Manifest): void {
  mkdirSync(join(home, 'records'), { recursive: true });
  writeFileSync(`${file(home)}.tmp`, JSON.stringify(manifest));
  renameSync(`${file(home)}.tmp`, file(home));
}

/** null when nothing was recorded or what is there is not a record. */
export function readManifest(home: string): Manifest | null {
  try {
    const m = JSON.parse(readFileSync(file(home), 'utf8'));
    return Array.isArray(m?.tools) && typeof m.layers === 'string' && (m.release === null || typeof m.release === 'string') ? m : null;
  } catch { return null; }
}
