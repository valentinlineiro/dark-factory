// "Done" criteria and what agents answer. Agent output is untrusted: validate everything.
import type { CriterionResult, Status } from './run.ts';

export interface Criterion {
  id: number; kind: 'test' | 'judged'; text: string;
  testTitle?: string; // kind 'test': Playwright title that proves it
  inspect?: string; failsWhen?: string; shots?: string[]; // kind 'judged'
}

export class InvalidOutput extends Error {}

const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const object = (v: unknown): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new InvalidOutput('expected a JSON object');
  return v as Record<string, unknown>;
};
const need = (ok: boolean, message: string) => { if (!ok) throw new InvalidOutput(message); };

/** `judged: false` for a project with nothing to look at, such as an API. */
export function parseCriteria(json: unknown, { judged = true } = {}): Criterion[] {
  need(Array.isArray(json) && json.length > 0, 'criteria must be a non-empty list');
  const ids = new Set<number>();
  return (json as unknown[]).map((raw) => {
    const c = object(raw) as unknown as Criterion;
    need(Number.isInteger(c.id) && !ids.has(c.id), `criterion id missing or repeated: ${c.id}`);
    ids.add(c.id);
    need(text(c.text), `criterion ${c.id} has no text`);
    if (c.kind === 'test') need(text(c.testTitle), `criterion ${c.id} needs testTitle`);
    else if (c.kind === 'judged') {
      need(judged, `criterion ${c.id} is judged, but this project has nothing to look at: make it a test`);
      need(text(c.inspect) && text(c.failsWhen), `criterion ${c.id} needs inspect and failsWhen`);
      need(Array.isArray(c.shots) && c.shots.length > 0 && c.shots.every((s) => /^[\w][\w.-]*\.png$/.test(s)),
        `criterion ${c.id} needs shots named like name.png`);
    } else throw new InvalidOutput(`criterion ${c.id} has unknown kind`);
    return c;
  });
}

/** Index just past the brace that closes the one at `start`, or -1. */
function closing(s: string, start: number): number {
  let depth = 0, inString = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

export function extractJson(stdout: string): unknown {
  let found: { value: unknown } | null = null;
  for (let i = stdout.indexOf('{'); i !== -1; ) {
    const end = closing(stdout, i);
    let next = i + 1;
    if (end !== -1) {
      try { found = { value: JSON.parse(stdout.slice(i, end)) }; next = end; } catch { /* not JSON */ }
    }
    i = stdout.indexOf('{', next);
  }
  if (!found) throw new InvalidOutput('no JSON object in the output');
  return found.value;
}

export function parseDefects(v: unknown): string[] {
  const list = object(v).defects;
  need(Array.isArray(list), 'expected a defects list');
  return (list as unknown[]).filter(text) as string[];
}

export interface Suspect { title: string; fault: 'test' | 'build' | 'unsure'; why: string }

export function parseSuspects(v: unknown, titles: string[]): Suspect[] {
  const list = object(v).tests;
  need(Array.isArray(list), 'expected a tests list');
  const by = new Map((list as unknown[]).map((r) => [object(r).title, object(r)]));
  return titles.map((title) => {
    const r = by.get(title);
    return { title, fault: r?.fault === 'test' || r?.fault === 'build' ? r.fault : 'unsure',
      why: text(r?.why) ? r!.why as string : 'no reason given' };
  });
}

export function parseDefiner(v: unknown): { status: 'defined' } | { status: 'asked'; question: string } {
  const o = object(v);
  if (o.status === 'defined') return { status: 'defined' };
  need(o.status === 'asked' && text(o.question), 'definer must answer defined, or asked with a question');
  return { status: 'asked', question: o.question as string };
}

export function parseBuilder(v: unknown): { status: 'built' } | { status: 'blocked'; reason: string } {
  const o = object(v);
  if (o.status === 'built') return { status: 'built' };
  need(o.status === 'blocked' && text(o.reason), 'builder must answer built, or blocked with a reason');
  return { status: 'blocked', reason: o.reason as string };
}

export function parseJudgement(v: unknown, judged: Criterion[]): CriterionResult[] {
  const results = object(v).results;
  need(Array.isArray(results), 'judge must answer with a results list');
  const by = new Map((results as unknown[]).map((r) => [object(r).id, object(r)]));
  return judged.map(({ id }) => {
    const r = by.get(id);
    const status: Status = r?.status === 'pass' || r?.status === 'fail' ? r.status : 'unsure';
    const evidence = text(r?.evidence) ? r!.evidence as string : 'the judge gave no evidence';
    return { id, status, evidence }; // built field by field: the judge cannot claim a user ruling
  });
}

export type Size = 'bug' | 'full';

export function parseSize(v: unknown): Size {
  const size = object(v).size;
  need(size === 'bug' || size === 'full', 'definer must say size: "bug" or "full"');
  return size as Size;
}

/** What keeps a definition from being a small bug's. sources: the text of each test file. */
export function bugError(criteria: Criterion[], sources: string[]): string | null {
  if (criteria.length !== 1) return 'a bug takes exactly one criterion; if it needs more, answer size "full"';
  // ponytail: reads the source text, so a renamed `test` or one in a comment fools it; ask Playwright to list if that happens
  const calls = sources.flatMap((s) => [...s.matchAll(
    /(?<![.\w$])test(?:(?:\.(?:only|fail))?\s*\(\s*|\.(?:skip|fixme)\s*\(\s*(?=['"`]))/g,
  )].map((m) => s.slice(m.index + m[0].length)));
  if (calls.length !== 1) return 'a bug takes exactly one test in tests/';
  const literal = /^(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`$\\]|\\.|\$(?!\{))*`)\s*,/;
  return literal.test(calls[0]!) ? null : 'a bug test needs its title written out as a string';
}
