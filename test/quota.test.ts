import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAgyUsage, parseClaudeUsage, parseSignInEnd } from '../src/domain/quota.ts';
import { lines, quota, type QuotaDeps } from '../src/application/quota.ts';

// What the tools printed (claude 2.1.355, agy 1.6.1).
const CLAUDE = `You are currently using your subscription to power your Claude Code usage

Current session: 7% used · 1h 56m of 5h · resets Dec 22, 6:50pm (Europe/Madrid)
Current week (all models): 27% used · day 3 of 7 · resets Dec 26, 6pm (Europe/Madrid)

What's contributing to your usage?
Approximate · sessions on this machine only · shares overlap
`;
const AGY = 'Gemini Models\tWeekly Limit Remaining\t0%\t2026-12-23T08:31:25Z\nGemini Models\tFive Hour Limit Remaining\tdisabled\t\nClaude and GPT models\tWeekly Limit Remaining\t100%\t\n';

test('shouldReadTheSessionAndWeekClaudeHasLeftAndWhenEachResets', () => {
  assert.deepEqual(parseClaudeUsage(CLAUDE), [
    { scope: 'all models', window: 'five-hour', left: 93, resets: 'Dec 22, 6:50pm (Europe/Madrid)' },
    { scope: 'all models', window: 'weekly', left: 73, resets: 'Dec 26, 6pm (Europe/Madrid)' },
  ]);
});

test('shouldKeepAModelSpecificWeeklyLimitSeparateFromTheOverallOne', () => {
  const [w] = parseClaudeUsage('Current week (Opus only): 90% used · resets Dec 26, 6pm');
  assert.deepEqual(w, { scope: 'Opus only', window: 'weekly', left: 10, resets: 'Dec 26, 6pm' });
});

test('shouldReadEveryLimitAgyReportsAndMarkADisabledOneAsOff', () => {
  assert.deepEqual(parseAgyUsage(AGY), [
    { scope: 'Gemini Models', window: 'weekly', left: 0, resets: '2026-12-23T08:31:25Z' },
    { scope: 'Gemini Models', window: 'five-hour', left: null, resets: null },
    { scope: 'Claude and GPT models', window: 'weekly', left: 100, resets: null },
  ]);
});

test('shouldRefuseToGuessWhenTheOutputIsNotWhatWasExpected', () => {
  assert.throws(() => parseClaudeUsage('Something else entirely'), /nothing this can read/);
  assert.throws(() => parseAgyUsage('error: not logged in'), /nothing this can read/);
});

function deps(over: Partial<QuotaDeps> = {}): QuotaDeps {
  return { read: async (t) => (t === 'claude' ? CLAUDE : t === 'agy' ? AGY : null), unready: () => null, ...over };
}

test('shouldAskEachToolItsOwnUsageAndSayWhyOneCannotBeRead', async () => {
  const readings = await quota(deps({ unready: (t) => (t === 'agy' ? 'not signed in: run factory login agy' : null), read: async (t) => { if (t === 'claude') throw new Error('exit 1: boom\nmore'); return null; } }),
    ['claude', 'agy', 'opencode']);
  assert.deepEqual(readings.map((r) => [r.tool, r.windows.length, r.note]), [
    ['claude', 0, 'unknown: exit 1: boom'], ['agy', 0, 'not signed in: run factory login agy'], ['opencode', 0, 'no quota to read: its usage is not metered here'],
  ]);
});

test('shouldPrintOneLinePerLimitWithWhatIsLeftAndWhenItResets', async () => {
  const out = lines(await quota(deps(), ['claude', 'agy', 'opencode']));
  assert.equal(out.length, 6);
  assert.match(out[0]!, /^claude\s+all models\s+five-hour\s+93% left {2}resets Dec 22, 6:50pm/);
  assert.match(out[2]!, /^agy\s+Gemini Models\s+weekly\s+0% left {2}resets 2026-12-23/);
  assert.match(out[3]!, /five-hour\s+off$/);
});

const NEAR = 'Warning: this sign-in ends between 2026-12-26 and 2026-12-29 (in 3 days at the earliest). Renewing it does not move those dates. Run claude auth login before then, or use claude setup-token for unattended jobs.\n';

test('shouldReadWhenTheSignInEndsAndStillReadTheLimitsBelowTheWarning', () => {
  assert.deepEqual(parseSignInEnd(NEAR + CLAUDE), { from: '2026-12-26', to: '2026-12-29' });
  assert.equal(parseSignInEnd(CLAUDE), null);
  assert.equal(parseClaudeUsage(NEAR + CLAUDE).length, 2);
});

test('shouldPutTheSignInWarningUnderTheToolThatGaveItInFactoryQuota', async () => {
  const readings = await quota({ unready: () => null, read: async (t) => (t === 'claude' ? NEAR + CLAUDE : AGY) }, ['claude', 'agy']);
  const out = lines(readings);
  assert.equal(out.filter((l) => l.startsWith('!')).length, 1);
  assert.match(out.find((l) => l.startsWith('!'))!, /^! claude: the sign-in ends between 2026-12-26 and 2026-12-29: run claude auth login before then$/);
  assert.equal(readings.find((r) => r.tool === 'agy')!.signIn, undefined);
});
