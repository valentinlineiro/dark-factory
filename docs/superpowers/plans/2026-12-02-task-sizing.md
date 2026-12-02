# Task Sizing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The definer sizes each goal, and the program holds a small bug to one criterion and one test.

**Architecture:** Two pure checks in the domain (the size in the reply, the shape of a bug definition). `define` applies them as ordinary invalid definer output, records the size in `<run>/size` and writes it into `done.md`. Test fix proposals reuse the same check.

**Tech Stack:** TypeScript on Node 24 run directly, `node:test`, no dependencies.

**Spec:** `docs/superpowers/specs/2026-12-02-dark-factory-task-sizing-design.md`

## Global Constraints

- Work only in the worktree `/home/valentin/code/active/dark-factory-sizing`, branch `feat/task-sizing`. A live run reads the main checkout's `prompts/`.
- No new dependencies. Tests are named `shouldXWhenY`. Agent output is untrusted: read it with `readOutput`.
- The reply is `{"status":"defined","size":"bug"|"full"}`. The fixer's reply stays `{"status":"defined"}`.
- Unchanged: project checks, rehearsal, attacker, confidence, protected paths, screen sizes.
- Do not push or merge without the user's answer.

## Review Focus

- A redefined `done.md` already carries a `Size:` line: the new one replaces it, never two. (Task 2)
- `test.describe(`, `test.beforeEach(`, `test.skip(condition, …)` and `/x/.test(y)` are not tests. (Task 1)
- Attack tests added after approval do not count against a bug's one test in a fix proposal. (Task 3)
- A fix proposal that adds a second test to a bug run is refused. (Task 3)
- A run made before this change has no `size` file: its fix proposals are treated as `full`. (Task 3)

---

### Task 1: The size and shape checks

**Files:**
- Modify: `src/domain/criteria.ts`
- Test: `test/criteria.test.ts`

**Interfaces:**
- Produces: `type Size = 'bug' | 'full'`; `parseSize(v: unknown): Size` (throws `InvalidOutput('definer must say size: "bug" or "full"')`); `bugError(criteria: Criterion[], sources: string[]): string | null` (`sources`: the text of each test file).

- [ ] **Step 1: Write the failing tests**

```ts
const one: Criterion = { id: 1, kind: 'test', text: 'plays', testTitle: 'plays' };

test('shouldRequireASizeWhenTheDefinerDefines', () => {
  assert.equal(parseSize({ status: 'defined', size: 'bug' }), 'bug');
  assert.equal(parseSize({ status: 'defined', size: 'full' }), 'full');
  assert.throws(() => parseSize({ status: 'defined' }), InvalidOutput);
  assert.throws(() => parseSize({ status: 'defined', size: 'small' }), InvalidOutput);
});

test('shouldAcceptABugWhenThereIsOneCriterionAndOneTest', () => {
  const spec = `test.describe('d', () => {
    test.beforeEach(async () => {});
    test('plays', async () => { test.skip(false, 'why'); /a/.test('a'); });
  });`;
  assert.equal(bugError([one], [spec]), null);
  assert.equal(bugError([judged], ["test('shot', () => {})"]), null);
});

test('shouldRefuseABugWhenThereIsMoreThanOneCriterionOrTest', () => {
  assert.match(bugError([one, judged], ["test('plays', f)"])!, /one criterion/);
  assert.match(bugError([one], ["test('plays', f); test('other', f)"])!, /one test/);
  assert.match(bugError([one], ["test('plays', f)", "test.only('other', f)"])!, /one test/);
  assert.match(bugError([one], ["test('plays', f); test.skip('other', f)"])!, /one test/);
  assert.match(bugError([one], ['// nothing'])!, /one test/);
});

test('shouldRefuseABugWhenTheTestTitleIsGenerated', () => {
  assert.match(bugError([one], ['for (const t of ts) test(t, f)'])!, /written out/);
  assert.match(bugError([one], ['for (const t of ts) test(`plays ${t}`, f)'])!, /written out/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test test/criteria.test.ts` — Expected: FAIL, `parseSize` is not exported.

- [ ] **Step 3: Implement**

```ts
export function bugError(criteria: Criterion[], sources: string[]): string | null {
  if (criteria.length !== 1) return 'a bug takes exactly one criterion; if it needs more, answer size "full"';
  // ponytail: reads the source text, so a renamed `test` or one in a comment fools it; ask Playwright to list if that happens
  const calls = sources.flatMap((s) => [...s.matchAll(
    /(?<![.\w$])test(?:(?:\.(?:only|fail))?\s*\(\s*|\.(?:skip|fixme)\s*\(\s*(?=['"`]))/g,
  )].map((m) => s.slice(m.index + m[0].length)));
  if (calls.length !== 1) return 'a bug takes exactly one test in tests/';
  return /^(['"]|`(?:[^`$\\]|\\.|\$(?!\{))*`)/.test(calls[0]!) ? null : 'a bug test needs its title written out as a string';
}
```

`parseSize` follows the other parsers in the file.

- [ ] **Step 4: Run to verify pass** — `node --test test/criteria.test.ts`, all pass.

- [ ] **Step 5: Commit** — `feat: check the size and shape of a definition`

### Task 2: The definer sizes the goal

**Files:**
- Modify: `src/application/steps.ts` (`define`, ~line 100-133), `src/application/suspect.ts` (next to `missingTitle`), `prompts/definer.md`
- Test: `test/flow.test.ts`

**Interfaces:**
- Consumes: `parseSize`, `bugError`, `Size` from Task 1.
- Produces: `testSources(folder: string, files: string[]): string[]` exported from `suspect.ts`: the text, via `readOutput`, of every file under `tests/` whose path does not start with `tests/attack-`. A file `<run>/size` containing exactly `bug` or `full`. `done.md` starting with `Size: small bug (one test)\n\n` or `Size: full\n\n`.

- [ ] **Step 1: Extend the fake definer in `setup`**

Add options `size?: string` (default `'full'`) and `spec?: string` (replaces the written `tests/a.spec.ts`). The definer branch (not the fixer branch) replies `JSON.stringify({ status: 'defined', size: over.size ?? 'full' })`.

- [ ] **Step 2: Write the failing tests**, using the file's existing way of creating a run:
  - `shouldShowTheSizeWhenABugIsDefined` (`size: 'bug'`): phase `awaiting-approval`; `done/done.md` starts with `Size: small bug (one test)\n\n`; `size` reads `bug`.
  - `shouldRejectTheDefinitionWhenABugHasTwoTests` (`size: 'bug'`, `spec: "test('works', f); test('more', f)"`): the run ends `escalated`, as for any definer that keeps giving unusable output, and the escalation text contains `exactly one test`.
  - `shouldRejectTheDefinitionWhenTheSizeIsMissing` (`size: ''`): `escalated`, text contains `must say size`.
  - `shouldKeepOneSizeLineWhenDoneIsRedefined` (`size: 'bug'`): append a line to `done/done.md`, `approve`; afterwards `done.md.match(/^Size:/gm).length === 1` and the appended line is still there.

- [ ] **Step 3: Run to verify failure** — `node --test test/flow.test.ts`, the four new tests FAIL.

- [ ] **Step 4: Implement in `define`**

In the validator, when `status === 'defined'`: `const size = parseSize(v)`, and after the `missingTitle` check, for `bug`, throw `InvalidOutput(bugError(criteria, testSources(out, files)))` when non-null. Return `{ ...answer, size }`. After copying `out` to `done`: remove any line starting `Size: ` from `done/done.md` together with the blank line after it, prepend the new line, write `<run>/size`, and only then write `done.sha`.

- [ ] **Step 5: Add to `prompts/definer.md`**, before `Rules:`, and replace the reply line:

```markdown
First, size the goal:
- "bug": existing behaviour is broken and the goal asks only to fix it.
- "full": anything else, or any doubt.

For a bug, write exactly one criterion and exactly one test(), with its title written out as a
string, no loop. It reproduces the bug and fails on today's code. Add no criteria for what must keep
working: the repository's own tests and later checks cover that. If the bug is only visual, the one
criterion is "judged" and the one test takes its screenshot. Keep done.md short.
```

```markdown
Reply with only this JSON:
{"status":"defined","size":"bug"} or {"status":"defined","size":"full"} or {"status":"asked","question":"..."}
```

- [ ] **Step 6: Run all tests** — `npm test`, all pass (223 before this plan, plus the new ones).

- [ ] **Step 7: Commit** — `feat: the definer sizes the goal and a bug gets one test`

### Task 3: Fix proposals keep a bug small

**Files:**
- Modify: `src/application/suspect.ts` (`proposalError`), `README.md`
- Test: `test/flow.test.ts`

**Interfaces:**
- Consumes: `bugError`, `testSources`, `<run>/size`.
- Produces: `proposalError(dir, out)` also returns `bugError(...)` when `<run>/size` is `bug`. A missing file means `full`.

- [ ] **Step 1: Write the failing test** `shouldRefuseAFixWhenItGrowsABugPastOneTest`, next to the existing direct `proposalError` tests (~line 430) and built the same way, with `size` = `bug`:
  - proposal adds `test('more', f)` → matches `/exactly one test/`;
  - `tests/attack-1-x.spec.ts` present in both `frozen` and the proposal, with the matching `Attack test: ` criterion in both `criteria.json` → `null`;
  - `size` file removed, second test added → `null`.

For the second case, pass `bugError` only the criteria for which `isAttack` is false.

- [ ] **Step 2: Run to verify failure** — `node --test test/flow.test.ts`.
- [ ] **Step 3: Implement** in `proposalError`, after the `missingTitle` check.
- [ ] **Step 4: Add to `README.md`** under `## Use`:

```markdown
The definer sizes each goal. A `bug` (broken behaviour, only to be fixed) gets one criterion and one
test; anything else is `full`. The size is the first line of `done.md`. To overrule it, say so in
that file before approving. Keep a bug's goal to the bug.
```

- [ ] **Step 5: Run all tests** — `npm test`, all pass.
- [ ] **Step 6: Commit** — `feat: a test fix cannot grow a bug past one test`
