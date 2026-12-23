// What each kind of waiting is called, and what a sheet may claim.
import type { Need, Sheet } from '../../../src/application/sheet-types';

export const HEADINGS: Record<Need, string> = {
  approval: 'Is this what “done” means?', answer: 'The factory has a question', ship: 'Ship this change?',
  'test-fix': 'Use this fix to a locked test?', 'stopped-ship': 'Shipping stopped. What now?',
  verdict: 'Did it work?', resume: 'This run stopped midway',
};
export const SHORT: Record<Need, string> = {
  approval: 'approve “done”', answer: 'answer a question', ship: 'ship?', 'test-fix': 'approve a test fix',
  'stopped-ship': 'shipping stopped', verdict: 'did it work?', resume: 'stopped midway',
};

export const heading = (s: Sheet) => s.need ? HEADINGS[s.need] : s.busy ? 'The factory is working on this'
  : s.phase === 'stopped' ? 'This run was stopped' : 'Nothing to decide here';

const ids = (s: Sheet, wanted: (status: string | null) => boolean) =>
  s.criteria.filter((c) => wanted(c.status)).map((c) => c.id).join(', ');

/** One line on the criteria that never rounds a failing or unjudged one up to success. */
export function tally(s: Sheet): string {
  if (!s.criteria.length || s.criteria.every((c) => c.status === null)) return 'No criteria results: not checked.';
  const passing = s.criteria.filter((c) => c.status === 'pass').length;
  if (passing === s.criteria.length) return `All ${passing} criteria pass.`;
  const failing = ids(s, (x) => x === 'fail'), open = ids(s, (x) => x !== 'pass' && x !== 'fail');
  return [`${passing} of ${s.criteria.length} criteria pass.`,
    ...(failing ? [`Failing: ${failing}.`] : []), ...(open ? [`Not judged: ${open}.`] : [])].join(' ');
}

export const STATUS: Record<string, string> = { pass: 'passes', fail: 'fails', unsure: 'unsure' };

export const STOPS: Record<string, string> = {
  question: 'It asked you something.', blocked: 'The builder is blocked.', builds: 'No build is left.',
  unsure: 'The judge is unsure.', limit: 'A run limit is spent.', 'no-tool': 'No agent could do the step.',
  protected: 'Protected files changed.', confidence: 'Confidence is below the threshold.', ship: 'Shipping stopped.',
  'faulty-test': 'A locked test looks faulty.', 'fix-refused': 'No usable fix for the suspected test.',
};

export interface AttackSummary { open: string[]; unchecked: string[]; concerns: string[]; raw: string }

const TEST = /^\S+ ".*": (\w+)(?:, judged (\w+))?$/;
const list = (lines: string[], label: string) =>
  lines.filter((l) => l.startsWith(label)).flatMap((l) => l.slice(label.length).split('; '));

/** What stands open before shipping, taken from what the run recorded and nothing else. */
export function attackSummary(s: Sheet): AttackSummary {
  const notes = s.attack?.notes ?? '', lines = notes.split('\n');
  const tests = lines.flatMap((l) => TEST.exec(l) ?? []).length ? lines.map((l) => TEST.exec(l)).filter((m) => m !== null) : [];
  const failed = tests.filter((m) => m[1] !== 'passed');
  const judged = [...new Set(failed.map((m) => m[2]).filter(Boolean))]
    .map((ruling) => `${failed.filter((m) => m[2] === ruling).length} ${ruling}`).join(', ');
  const open: string[] = [];
  if (!s.attack) open.push('Not attacked.');
  else if (failed.length) open.push(`${failed.length} of ${tests.length} attack tests failed${judged ? ` (${judged})` : ''}.`);
  else if (tests.length) open.push(`All ${tests.length} attack tests passed.`);
  else if (notes) open.push(notes);
  if (s.attack?.protected.length) open.push(`Protected files changed: ${s.attack.protected.join(', ')}`);
  open.push(s.confidence === null ? 'No confidence score.' : `Confidence ${s.confidence}; it ships alone from ${s.threshold}.`);
  return { open, unchecked: list(lines, 'Not checked: '), concerns: list(lines, 'Concerns: '), raw: tests.length ? notes : '' };
}

/** How old a reading is, in words ("read 5 min ago"); "no reading yet" when there is none. */
export function readAge(at: string | null, now = Date.now()): string {
  if (!at) return 'no reading yet';
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  return `read ${minutes < 60 ? `${minutes} min` : minutes < 2880 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} days`} ago`;
}
