// The files behind `factory tool add`: binaries in <home>/tools, and the image layered on them.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Added } from '../application/local-tools.ts';

const dir = (home: string) => join(home, 'tools');

function sha256(file: string): string {
  const hash = createHash('sha256'), buffer = Buffer.alloc(1 << 20), fd = openSync(file, 'r');
  try { for (let n; (n = readSync(fd, buffer)) > 0;) hash.update(buffer.subarray(0, n)); } finally { closeSync(fd); }
  return hash.digest('hex');
}

export function added(home: string): Added[] {
  if (!existsSync(dir(home))) return [];
  return readdirSync(dir(home)).sort().map((name) => ({ name, digest: sha256(join(dir(home), name)) }));
}

/** An x86-64 Linux executable: the ELF magic, 64-bit class, machine 0x3e. The image is x86-64, so another build would only fail inside a run. */
export function isElf(file: string): boolean {
  const fd = openSync(file, 'r'), head = Buffer.alloc(20);
  try { readSync(fd, head, 0, 20, 0); } finally { closeSync(fd); }
  return head.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) && head[4] === 2 && head.readUInt16LE(18) === 0x3e;
}

export function store(home: string, name: string, file: string): void {
  mkdirSync(dir(home), { recursive: true, mode: 0o700 });
  copyFileSync(file, join(dir(home), name));
  chmodSync(join(dir(home), name), 0o755);
}

export function drop(home: string, name: string): boolean {
  const file = join(dir(home), name);
  if (!existsSync(file)) return false;
  rmSync(file);
  return true;
}

export function labelled(): string {
  try { return execFileSync('docker', ['image', 'inspect', '-f', '{{index .Config.Labels "df.tools"}}', 'dark-factory:latest'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return ''; }
}

/** The release image plus the tools, built with <home>/tools as the context. The Dockerfile goes in on stdin, so nothing is written next to the binaries. */
export function build(home: string, base: string, names: string[], tag: string): void {
  const dockerfile = [`FROM ${base}`, ...names.map((n) => `COPY --chmod=0755 ${n} /usr/local/bin/${n}`), `LABEL df.tools=${tag}`].join('\n') + '\n';
  execFileSync('docker', ['build', '-t', 'dark-factory:latest', '-f', '-', dir(home)], { input: dockerfile, stdio: ['pipe', 'inherit', 'inherit'] });
}
