#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runContainer, removeContainer } from './adapters/docker.ts';
import { prepareHome } from './adapters/tools.ts';
import { checkShip, githubRemote } from './adapters/github.ts';
import { readRecord, summary } from './adapters/record.ts';
import { popup, printable } from './adapters/notify.ts';
import { runDir } from './adapters/store.ts';
import { answer, approve, createRun, drive, fixTest, rollbackRun, shipNow, verdict, type Deps } from './application/steps.ts';

const USAGE = `factory new <repo> "<goal>" [--project <name>]
factory approve <run>
factory run <run>
factory answer <run> "<text>" [--add-runs N] [--add-hours H] [--rule ID=pass|fail]... [--redefine]
factory fix-test <run> "<what is wrong>"
factory verdict <run> yes|no
factory ship <run>
factory rollback <run>
factory record`;

class Usage extends Error {}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: 'string' }, 'add-runs': { type: 'string' }, 'add-hours': { type: 'string' },
      rule: { type: 'string', multiple: true }, redefine: { type: 'boolean' },
    },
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

  switch (command) {
    case 'new': await createRun(deps, need(first), need(second), values.project); break;
    case 'approve': await approve(deps, runDir(root, need(first))); break;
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
    case 'ship': await shipNow(deps, runDir(root, need(first))); break;
    case 'rollback': await rollbackRun(deps, runDir(root, need(first))); break;
    case 'record': console.table(summary(readRecord(root))); break;
    case 'verdict':
      if (second !== 'yes' && second !== 'no') throw new Usage(USAGE);
      verdict(deps, runDir(root, need(first)), second);
      break;
    default: throw new Usage(USAGE);
  }
}

main().catch((error) => {
  console.error(printable(error instanceof Usage ? error.message : `factory: ${error.message}`));
  process.exitCode = error instanceof Usage ? 2 : 1;
});
