// Turns a click into one command line, or refuses it. The command itself does the work and checks again.
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Need } from '../application/inbox.ts';
import { setAside, sheet } from '../application/sheet.ts';
import { runDir } from '../adapters/store.ts';

export class Refused extends Error {
  status: number;
  constructor(status: number, reason: string) { super(reason); this.status = status; }
}

type Body = Record<string, unknown>;
const bad = (reason: string): never => { throw new Refused(400, reason); };
const text = (body: Body) => typeof body.text !== 'string' || !body.text.trim() ? bad('write something first')
  : body.text.includes('\0') ? bad('the text holds a character a command cannot carry') : body.text;
const positive = (flag: string, value: unknown) =>
  value === undefined ? [] : typeof value === 'number' && value > 0 ? [`--${flag}=${value}`] : bad(`${flag} must be a positive number`);
const rules = (rulings: unknown) => Object.entries((rulings ?? {}) as Body).map(([id, status]) =>
  /^\d+$/.test(id) && (status === 'pass' || status === 'fail') ? `--rule=${id}=${status}` : bad('a ruling is pass or fail'));

export const ACTIONS: Record<string, Need[] | 'any'> = {
  approve: ['approval', 'test-fix'], answer: ['answer', 'ship', 'test-fix', 'approval'], ship: ['ship', 'stopped-ship'],
  rollback: ['stopped-ship', 'verdict'], verdict: ['verdict'], resume: ['resume'], aside: 'any',
};

/** The command for an action. Everything after `--` is a plain argument, whatever it starts with. */
export function argvFor(action: string, id: string, body: Body, need: Need | null): string[] {
  switch (action) {
    case 'approve': return ['approve', '--run', '--', id];
    case 'answer': {
      const said = text(body);
      // Before approval nothing is stopped: `done.md` carries the words, and its change redefines.
      if (need === 'approval') return ['approve', '--run', '--', id];
      return ['answer', ...(body.redefine === true ? ['--redefine'] : []), ...positive('add-runs', body.addRuns),
        ...positive('add-hours', body.addHours), ...rules(body.rulings), '--', id, said];
    }
    case 'ship': case 'rollback': return [action, '--', id];
    case 'verdict':
      return body.verdict === 'yes' || body.verdict === 'no' ? ['verdict', '--', id, body.verdict] : bad('yes or no');
    case 'resume': return ['run', '--', id];
    default: throw new Refused(404, 'not found');
  }
}

/** Checks that what the user saw is still true. Returns the command to start, or null when nothing needs one. */
export function decide(root: string, id: string, action: string, body: Body): string[] | null {
  const allowed = Object.hasOwn(ACTIONS, action) ? ACTIONS[action]! : bad('not found');
  const now = sheet(root, id);
  if (now.busy) throw new Refused(409, 'the factory is working on this run');
  if (action === 'aside') {
    setAside(root, id, body.aside === true);
    return null;
  }
  if (body.version !== now.version) throw new Refused(409, 'the run changed since you opened it: look again');
  if (allowed !== 'any' && !(now.need && allowed.includes(now.need)))
    throw new Refused(409, `the run is not waiting for that`);
  if (action === 'rollback' && !now.pushed) throw new Refused(409, 'nothing was pushed, so nothing can be rolled back');
  const argv = argvFor(action, id, body, now.need);
  if (action === 'answer' && now.need === 'approval') {
    const done = join(runDir(root, id), 'done/done.md');
    if (!existsSync(done)) throw new Refused(409, 'done.md is missing');
    appendFileSync(done, `\n\n## Send back\n\n${body.text}\n`);
  }
  return argv;
}
