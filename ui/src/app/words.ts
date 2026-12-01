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

export const heading = (s: Sheet) => s.need ? HEADINGS[s.need] : s.busy ? 'The factory is working on this' : 'Nothing to decide here';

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
