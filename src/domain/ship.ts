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

/**
 * Repositories the factory may push to on its own. agent-hub's rule is that merging and deploying are always
 * Vale's decision, so a repository not listed here is never shipped by the factory: it builds a preview and
 * the owner merges. Adding one is a code change, reviewed like any other.
 */
export const SHIP_ALLOWLIST = ['valentinlineiro/piano-coach'];

/** `owner/name` of a GitHub remote url, or null. */
// Anchored: `https://evil.example/github.com/me/app` is not a GitHub remote.
export const repoSlug = (url: string) =>
  /^(?:https:\/\/(?:[^/@\s]+@)?|ssh:\/\/git@|git@)github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? null;

/** Why the factory will not ship to this remote, or null when it may. */
export function shipRefusal(url: string, allowed: string[] = SHIP_ALLOWLIST): string | null {
  const slug = repoSlug(url);
  if (slug && allowed.some((a) => a.toLowerCase() === slug.toLowerCase())) return null;
  return `${slug ?? url} is not on the factory's shipping allowlist (SHIP_ALLOWLIST in src/domain/ship.ts). ` +
    'Merging and deploying there stay with you: remove "ship" from the project file, or add the repository to the list in a reviewed change.';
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

/**
 * Jobs that hold a secret and also run what the change controls: an install with scripts, a package
 * script, a file of the repository, a local action. The deploy token is then readable by any shipped change.
 * A line-by-line reading, not a YAML parser: it errs towards refusing, and it cannot see what a shell
 * script or a tool's own config would do.
 */
export function secretsExposure(workflows: Record<string, string>): string[] {
  const secret = /\bsecrets\s*\[|\bsecrets:\s*inherit|\bsecrets\.(?!GITHUB_TOKEN\b)\w+/i;
  const runs: [RegExp, string][] = [
    [/\b(?:npm|pnpm|yarn)\s+(?:run(?:-script)?|test|t|start|build|exec)\b/, 'a package script'],
    [/\b(?:npm\s+(?:ci|install|i)|pnpm\s+(?:install|i)|yarn\s+install)\b(?!.*--ignore-scripts)/, 'an install that runs scripts'],
    [/(?:^|[\s;&|(=])(?:\.{1,2}\/)?[\w.\/-]+\.(?:[cm]?[jt]s|py|sh|bash|rb)\b/, 'a file of the repository'],
    [/\buses:\s*\.\//, 'an action from the repository'],
  ];
  const found: string[] = [];
  for (const [path, text] of Object.entries(workflows)) {
    const lines = text.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s#.*$/, ''));
    const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
    if (start < 0) continue;
    const rest = lines.slice(start + 1);
    const indent = (l: string) => l.length - l.trimStart().length;
    const jobIndent = indent(rest.find((l) => l.trim() !== '') ?? '');
    const jobs: { name: string; body: string[] }[] = [];
    for (const l of rest) {
      if (l.trim() === '') continue;
      if (indent(l) < jobIndent) break;
      const key = indent(l) === jobIndent ? /^\s*([\w-]+):\s*$/.exec(l) : null;
      if (key) jobs.push({ name: key[1]!, body: [] }); else jobs.at(-1)?.body.push(l);
    }
    for (const { name, body } of jobs) {
      if (!body.some((l) => secret.test(l))) continue;
      const code = body.filter((l) => !/^\s*(?:-\s*)?(?:name|if):/.test(l));
      const what = [...new Set(runs.filter(([re]) => code.some((l) => re.test(l))).map(([, label]) => label))];
      if (what.length) found.push(`${path}: job "${name}" holds a secret and runs ${what.join(', ')}`);
    }
  }
  return found;
}
