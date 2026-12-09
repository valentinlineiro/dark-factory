#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runContainer, removeContainer } from './adapters/docker.ts';
import { prepareHome } from './adapters/tools.ts';
import { checkShip, githubRemote } from './adapters/github.ts';
import { readRecord, summary } from './adapters/record.ts';
import { popup, printable } from './adapters/notify.ts';
import { loadState, readRuns, runDir } from './adapters/store.ts';
import { touches } from './domain/touches.ts';
import { takeLock } from './adapters/lock.ts';
import { OPTIONS } from './cli-options.ts';
import { randomBytes } from 'node:crypto';
import { createServer } from './web/server.ts';
import { beginner, starter } from './web/start.ts';
import { tryBuild, untry } from './application/tryit.ts';
import { answer, approve, createRun, drive, fixTest, rollbackRun, shipNow, stopRun, verdict, type Deps } from './application/steps.ts';

const USAGE = `factory new <repo> "<goal>" [--project <name>]
factory approve <run> [--run]
factory run <run>
factory answer <run> "<text>" [--add-runs N] [--add-hours H] [--rule ID=pass|fail]... [--redefine]
factory fix-test <run> "<what is wrong>"
factory verdict <run> yes|no
factory ship <run> [--project <name>]
factory rollback <run>
factory stop <run>
factory try <run>
factory untry
factory record
factory ui [--port 4300]`;

class Usage extends Error {}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: OPTIONS,
  });
  const [command, first, second] = positionals;
  const root = resolve(new URL('..', import.meta.url).pathname);
  const deps: Deps = {
    root, run: runContainer, remove: removeContainer, home: (tool) => prepareHome(root, tool),
    say: (message) => console.log(printable(message)),
    notify: popup,
    checkShip,
    remote: (dir) => {
      const { ship } = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
      return githubRemote(join(dir, 'host.git'), ship.url, ship.branch, ship.workflow);
    },
    settings: JSON.parse(readFileSync(join(root, 'settings/tools.json'), 'utf8')),
  };
  const need = (value: string | undefined) => { if (!value) throw new Usage(USAGE); return value; };
  const number = (value: string | undefined) => {
    if (value === undefined) return undefined;
    if (!(Number(value) > 0)) throw new Usage(`not a positive number: ${value}`);
    return Number(value);
  };

  // Every command that changes a run holds it; `new` takes it once the run exists.
  const holds = ['approve', 'run', 'answer', 'fix-test', 'ship', 'rollback', 'verdict', 'try'].includes(command!);
  const release = holds && existsSync(runDir(root, need(first))) ? takeLock(runDir(root, first!)) : () => {};
  try { switch (command) {
    case 'new': await createRun(deps, need(first), need(second), values.project); break;
    case 'approve': {
      const dir = runDir(root, need(first));
      await approve(deps, dir);
      if (values.run && ['building', 'verifying'].includes(loadState(dir).phase)) await drive(deps, dir);
      break;
    }
    case 'run': await drive(deps, runDir(root, need(first))); break;
    case 'answer': {
      const rulings = values.rule && Object.fromEntries(values.rule.map((rule) => {
        const match = /^(\d+)=(pass|fail)$/.exec(rule);
        if (!match) throw new Usage(`--rule takes ID=pass or ID=fail, not ${rule}`);
        return [Number(match[1]), match[2] as 'pass' | 'fail'];
      }));
      await answer(deps, runDir(root, need(first)), need(second), {
        addRuns: number(values['add-runs']), addHours: number(values['add-hours']), rulings, redefine: values.redefine,
      });
      break;
    }
    case 'fix-test': await fixTest(deps, runDir(root, need(first)), need(second)); break;
    case 'ship': await shipNow(deps, runDir(root, need(first)), values.project); break;
    case 'stop': await stopRun(deps, runDir(root, need(first))); break; // takes the run itself, after ending whoever has it
    case 'rollback': await rollbackRun(deps, runDir(root, need(first))); break;
    case 'ui': {
      const port = number(values.port) ?? 4300;
      const token = randomBytes(32).toString('hex');
      const server = createServer({ root, token, start: starter(root), begin: beginner(root), dist: join(root, 'ui/dist/browser') });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
      console.log(`The factory's page: http://127.0.0.1:${port}/#k=${token}\nThe link is the key: do not share it. Ctrl-C stops the page, not the runs.`);
      break;
    }
    case 'try': await tryBuild({ root, run: runContainer, remove: removeContainer, say: deps.say }, runDir(root, need(first))); break;
    case 'untry': untry({ root, remove: removeContainer }); break;
    case 'record':
      console.table(summary(readRecord(root)));
      console.table(readRuns(root).map(({ state, entries, handShipped }) => {
        const { total, afterApproval } = touches(entries, handShipped);
        return { run: state.id, phase: state.phase, touches: total, 'after approval': afterApproval ?? '-',
          'active min': Math.round(state.activeMs / 60_000) };
      }));
      break;
    case 'verdict':
      if (second !== 'yes' && second !== 'no') throw new Usage(USAGE);
      verdict(deps, runDir(root, need(first)), second);
      break;
    default: throw new Usage(USAGE);
  } } finally { release(); }
}

main().catch((error) => {
  console.error(printable(error instanceof Usage ? error.message : `factory: ${error.message}`));
  process.exitCode = error instanceof Usage ? 2 : 1;
});
