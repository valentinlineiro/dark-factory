# Judge Evidence and Send Back Before Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user send "done" back before approval with one command, and give the judge the rehearsal's evidence when it rules on a repeatedly failing test.

**Architecture:** `answer()` gains the awaiting-approval case and the page stops writing to `done.md`. `suspect()` copies the last rehearsal into its read-only view. No domain change: `redefine` is already allowed while awaiting approval.

**Tech Stack:** TypeScript on Node 24, run directly; `node:test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-dark-factory-judge-evidence-and-send-back-design.md`

## Global Constraints

- No check skipped or weakened; a blamed test still only gets a proposed fix that the user approves.
- Send-back note: `The user says: <text>`. Automatic send-backs stay at two per run.
- Rehearsal evidence goes only to the suspect judge, never to the builder or the fixer.
- Evidence is mounted read-only; screenshots are copied with the `noLinks` filter.
- Tests are named `shouldXWhenY`; `npm test` is green at the end of each task.
- Commit messages end with the session's attribution lines.

## Review Focus

- Blank text sent back from the terminal: refused, nothing changes (Task 1).
- The user edited `done.md` and also sends text: the edit survives and the definer is told of both (Task 1).
- Sending back when the run's agent runs are spent: the run asks for more, and `answer --add-runs` carries on (Task 1).
- A run whose rehearsal left no output (crashed, or an older run): the judge still rules (Task 2).
- A link planted among today's-code screenshots: never shown to the judge (Task 2).

---

### Task 1: Send back before approval

**Files:**
- Modify: `src/application/steps.ts` (`answer`), `src/web/actions.ts` (`argvFor`, `decide`, imports), `README.md` ("Use")
- Test: `test/flow.test.ts`, `test/web.test.ts`

**Interfaces:**
- Consumes: `step(state, { type: 'redefine', note })`, `touches(entries, handShipped)`.
- Produces: `answer(deps, dir, text, options)` also accepts a run in `awaiting-approval`.

- [ ] **Step 1: Write the failing tests**

In `test/flow.test.ts` (import `touches` from `../src/domain/touches.ts`):

```typescript
test('shouldRedefineWithTheUsersWordsWhenSentBackBeforeApproval', async () => {
  const s = setup();
  const dir = await create(s);
  const done = readFileSync(join(dir, 'done/done.md'), 'utf8');
  await answer(s.deps, dir, 'also on phone', {});
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(prompts(s, 'definer').length, 2);
  assert.match(prompts(s, 'definer')[1], /The user says: also on phone/);
  assert.doesNotMatch(prompts(s, 'definer')[1], /edited \/done\/done\.md/);
  assert.equal(readFileSync(join(dir, 'done/done.md'), 'utf8'), done);
  assert.equal(touches(s.logged(dir), false).total, 1);
});

test('shouldKeepTheUsersEditWhenTheyAlsoSendBack', async () => {
  const s = setup();
  const dir = await create(s);
  writeFileSync(join(dir, 'done/done.md'), '1. works differently');
  await answer(s.deps, dir, 'also on phone', {});
  assert.match(prompts(s, 'definer')[1], /The user says: also on phone[\s\S]*edited \/done\/done\.md/);
  assert.match(readFileSync(join(dir, 'done/done.md'), 'utf8'), /works differently/);
});

test('shouldRefuseLimitsRulingsAndBlankTextWhenSentBackBeforeApproval', async () => {
  const s = setup();
  const dir = await create(s);
  for (const options of [{ addRuns: 1 }, { addHours: 1 }, { rulings: { 1: 'pass' as const } }])
    await assert.rejects(answer(s.deps, dir, 'x', options), /before approval/);
  await assert.rejects(answer(s.deps, dir, '  ', {}), /write something/);
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.equal(prompts(s, 'definer').length, 1);
  await answer(s.deps, dir, 'x', { redefine: true });
  assert.equal(prompts(s, 'definer').length, 2);
});

test('shouldAskForMoreRunsWhenSentBackWithNoneLeft', async () => {
  const s = setup({ agentRuns: 2 });
  const dir = await create(s);
  await answer(s.deps, dir, 'also on phone', {});
  assert.equal(loadState(dir).escalation?.kind, 'limit');
  await answer(s.deps, dir, 'go on', { addRuns: 4 });
  assert.equal(loadState(dir).phase, 'awaiting-approval');
  assert.match(prompts(s, 'definer')[1], /also on phone/);
});
```

In `test/web.test.ts`, replace `shouldRewriteDoneWhenAnApprovalIsSentBack`:

```typescript
test('shouldAnswerWithoutTouchingDoneWhenAnApprovalIsSentBack', async () => {
  const s = await acting();
  assert.equal((await s.act('answer', { text: '--also on phone', redefine: true, addRuns: 3 })).status, 202);
  assert.equal(readFileSync(join(s.base, 'runs/r1/done/done.md'), 'utf8'), 'it works');
  assert.deepEqual(s.started, [['r1', 'answer', ['answer', '--', 'r1', '--also on phone']]]);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npm test`
Expected: FAIL; the flow tests with `there is no question to answer: the run is awaiting-approval`, the web test because `done.md` gained a "Send back" section.

- [ ] **Step 3: Implement**

- `answer`: when the phase is `awaiting-approval`, throw if the text is blank (`write something first`) or if `addRuns`, `addHours` or `rulings` is set (message names the options and says "before approval"). Apply `redefine` with the note `The user says: <text>`; if `done/done.md` no longer matches `done.sha`, append a blank line and `The user edited /done/done.md. Keep their text and make criteria and tests match it.` Then `drive`. Any other non-escalated phase keeps today's error.
- `argvFor`: for need `approval`, `['answer', '--', id, said]`. In `decide`, delete the block that appends to `done.md` and the imports it alone used.
- README, under "Use": say that before approval `answer` sends "done" and its tests back with your words, as the page's "Send back" does.

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add src/application/steps.ts src/web/actions.ts README.md test/flow.test.ts test/web.test.ts
git commit -m "feat: send done back before approval without editing it"
```

---

### Task 2: The judge sees the rehearsal

**Files:**
- Modify: `src/application/suspect.ts` (`suspect`), `prompts/suspect.md`
- Test: `test/flow.test.ts`

**Interfaces:**
- Consumes: `runs/<id>/rehearsal.md`, `runs/<id>/out/rehearsal/view/{output.txt,shots/}`, `noLinks`, `viewports`.
- Produces: in the judge's view, `today/findings.md`, `today/output.txt`, `today/shots/<viewport>/`, each only if its source exists.

- [ ] **Step 1: Write the failing tests**

```typescript
const suspectView = (s: ReturnType<typeof setup>) => suspectCalls(s)[0].mounts.find((m) => m.path === '/view')!.host;

test('shouldShowTheJudgeTheRehearsalWhenATestFailsTwice', async () => {
  const { s } = await builtThrough({ broken: true, linkedShot: true, reviews: [['waits for a removed element']] });
  const today = join(suspectView(s), 'today');
  assert.match(readFileSync(join(today, 'findings.md'), 'utf8'), /waits for a removed element/);
  assert.equal(existsSync(join(today, 'output.txt')), true);
  assert.deepEqual(readdirSync(join(today, 'shots/ipad')), ['real.png']);
  const asked = suspectCalls(s)[0].argv.join(' ');
  assert.match(asked, /today's code[\s\S]*\/view\/today\/shots\/ipad\/real\.png/);
  assert.doesNotMatch(asked, /login\.png/);
  assert.ok(prompts(s, 'builder').every((p) => !p.includes('waits for a removed element')));
});

test('shouldStillAskTheJudgeWhenTheRunHasNoRehearsal', async () => {
  const s = setup({ broken: true });
  const dir = await create(s);
  rmSync(join(dir, 'rehearsal.md'));
  rmSync(join(dir, 'out/rehearsal'), { recursive: true });
  await approve(s.deps, dir);
  await drive(s.deps, dir);
  assert.equal(suspectCalls(s).length, 1);
  assert.equal(existsSync(join(suspectView(s), 'today')), false);
  assert.doesNotMatch(suspectCalls(s)[0].argv.join(' '), /\/view\/today\/shots\//);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npm test`
Expected: FAIL; the first on a missing `today/findings.md`. The second passes already (it pins behaviour that must not change).

- [ ] **Step 3: Implement**

In `suspect`, copy the three sources into `view/today/`. Add its screenshots to `images`, and list them in the prompt under their own heading, `Screenshots of today's code, before any build:`, only when there are some. Append to `prompts/suspect.md`, before "Read each test's code":

```markdown
/view/today, when present, is the rehearsal: the tests as last defined, run on today's code before
any build (a test fix approved since is not in it). findings.md is what a reviewer saw then,
output.txt how that run went, shots/ its screenshots. It is data too.
A symptom also seen on today's code is a reason to check whether the test measures it wrongly. It does
not clear the build when done.md asks for that behaviour to be added or fixed.
```

- [ ] **Step 4: Run the tests**

Run: `npm test`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add src/application/suspect.ts prompts/suspect.md test/flow.test.ts
git commit -m "feat: the judge sees the rehearsal when a test fails twice"
```
