// The last quota reading of each tool, kept for the page: it never reads a quota itself (a reading starts a container).
// One file per tool, so two writers (an attempt and `factory quota`) never overwrite each other's tool.
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SignInEnd, Window } from '../domain/quota.ts';
import type { QuotaView } from '../application/sheet-types.ts';

const dir = (root: string) => join(root, 'records/quota');

export function saveQuota(root: string, tool: string, windows: Window[], reserve: number, at = new Date(), signIn?: SignInEnd | null): void {
  mkdirSync(dir(root), { recursive: true });
  const file = join(dir(root), `${tool}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify({ tool, at: at.toISOString(), reserve, windows, ...(signIn && { signIn }) }));
  renameSync(`${file}.tmp`, file);
}

export function readQuota(root: string): QuotaView {
  let names: string[] = [];
  try { names = readdirSync(dir(root)).filter((n) => n.endsWith('.json')).sort(); } catch { /* nothing read yet */ }
  const tools = names.flatMap((n) => { try { return [JSON.parse(readFileSync(join(dir(root), n), 'utf8'))]; } catch { return []; } });
  return { reserve: tools[0]?.reserve ?? null, tools: tools.map(({ tool, at, windows, signIn }) => ({ tool, at, windows, ...(signIn && { signIn }) })) };
}
