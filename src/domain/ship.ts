// What the attacker says (untrusted: validate everything), and which changes a human must see.
import { InvalidOutput } from './criteria.ts';

export interface AttackTest { file: string; title: string; code: string }
export type Ruling = 'real' | 'wrong' | 'old' | 'unsure';
export interface Change { path: string; added: boolean; binary: boolean; special: boolean } // special: link or submodule

const need = (ok: boolean, message: string) => { if (!ok) throw new InvalidOutput(message); };
const object = (v: unknown): Record<string, unknown> => {
  need(typeof v === 'object' && v !== null && !Array.isArray(v), 'expected a JSON object');
  return v as Record<string, unknown>;
};
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : []);

export function parseAttack(v: unknown): { tests: AttackTest[] } {
  const raw = object(v).tests;
  need(Array.isArray(raw) && raw.length >= 1 && raw.length <= 5, 'the attacker must give 1 to 5 tests');
  const tests = (raw as unknown[]).map((r) => {
    const { file, title, code } = object(r) as unknown as AttackTest;
    need(typeof file === 'string' && /^[\w-]+\.spec\.ts$/.test(file), `bad test file name: ${file}`);
    need(typeof title === 'string' && title.trim() !== '' && typeof code === 'string' &&
      [`'`, `"`, '`'].some((q) => code.includes(q + title + q)), `${file} has no test titled "${title}"`);
    return { file, title, code };
  });
  need(new Set(tests.map((t) => t.file)).size === tests.length, 'test files must be unique');
  need(new Set(tests.map((t) => t.title)).size === tests.length, 'test titles must be unique');
  return { tests };
}

/** failToday: the files that also fail on the untouched commit, the only ones that can be `old`. */
export function parseRulings(v: unknown, files: string[], failToday: string[] = []): Record<string, Ruling> {
  const raw = object(v).rulings;
  need(Array.isArray(raw), 'the judge must answer with a rulings list');
  const by = new Map((raw as unknown[]).map((r) => [object(r).file, object(r).ruling]));
  return Object.fromEntries(files.map((file) => {
    const ruling = by.get(file);
    const known = ruling === 'real' || ruling === 'wrong' || (ruling === 'old' && failToday.includes(file));
    return [file, known ? ruling as Ruling : 'unsure'];
  }));
}

export function parseConfidence(v: unknown): { confidence: number | null; unchecked: string[]; concerns: string[] } {
  const o = object(v);
  const n = o.confidence;
  return {
    confidence: typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100 ? n : null,
    unchecked: strings(o.unchecked), concerns: strings(o.concerns),
  };
}

export const PROTECTED = ['.github/**', '**/package.json', '**/package-lock.json', '**/npm-shrinkwrap.json',
  '**/yarn.lock', '**/pnpm-lock.yaml', '**/.npmrc', '**/wrangler.*', '**/migrations/**',
  // wrangler reads these from the project folder, beside the deploy token.
  '**/.env*', '**/.env*/**', '**/.dev.vars*', '**/.wrangler/**',
  '**/*.pdf', '**/*.mxl', '**/*.musicxml', '**/*.xml'];

/** `**` spans folders, `*` stays within one. Case does not matter. */
const glob = (pattern: string) => new RegExp('^' + pattern
  .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  .replace(/\*\*\/|\*\*|\*/g, (m) => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : '[^/]*')) + '$', 'i');

export function protectedChanges(changes: Change[], extra: string[]): string[] {
  const patterns = [...PROTECTED, ...extra].map(glob);
  return changes
    .filter((c) => c.special || (c.added && c.binary) || patterns.some((p) => p.test(c.path)))
    .map((c) => c.path);
}
