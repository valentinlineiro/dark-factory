#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { homedir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AGENT_NETWORK, ensureEgress, imageTools, runContainer as unlimited, removeContainer, imageHas, runInteractive, type RunContainer } from './adapters/docker.ts';
import { ensureRoom, prune } from './adapters/prune.ts';
import { factoryHome, migrate, privateLoginDir, repoOf, settingsFile } from './adapters/home.ts';
import type { ToolName } from './adapters/tools.ts';
import { LOGIN_COMMAND, USAGE_COMMAND, prepareHome, unauthenticated } from './adapters/tools.ts';
import { loadKeys } from './adapters/keys.ts';
import { checkShip, githubRemote, syncRepo } from './adapters/github.ts';
import { appAuth, installedRepos, readApp } from './adapters/github-app.ts';
import { forgejoAuth, forgejoRemote, forgejoRepos, readForgejo } from './adapters/forgejo.ts';
import { registered, saveRegistered } from './adapters/registry.ts';
import { repoSlug, shipRefusal } from './domain/ship.ts';
import { register, unregister } from './application/register.ts';
import { readRecord, summary } from './adapters/record.ts';
import { onStop, popup, printable } from './adapters/notify.ts';
import { loadState, runDir } from './adapters/store.ts';
import { takeLock } from './adapters/lock.ts';
import { OPTIONS } from './cli-options.ts';
import { bashCompletion, detail, find, overview, suggest, usage } from './application/help.ts';
import { randomBytes } from 'node:crypto';
import { recordView } from './application/record-view.ts';
import { tryBuild, untry } from './application/tryit.ts';
import { init } from './application/init.ts';
import { upgrade } from './application/upgrade.ts';
import * as releases from './adapters/releases.ts';
import { login } from './application/login.ts';
import { addTool, removeTool, tagOf, type ToolDeps } from './application/local-tools.ts';
import * as localTools from './adapters/local-tools.ts';
import { doctor, plainReason, stamp, staleness, type Stamp } from './application/doctor.ts';
import { health } from './application/health.ts';
import { readManifest, writeManifest } from './adapters/image-manifest.ts';
import { costLines, lines, parseUsage, quota } from './application/quota.ts';
import { metered } from './application/meter.ts';
import { fits } from './application/forecast.ts';
import { RESERVE, type Reading } from './domain/forecast.ts';
import { parseSignInEnd, type Window } from './domain/quota.ts';
import { costs } from './domain/usage.ts';
import { appendUsage, readUsage } from './adapters/usage.ts';
import { readQuota, saveQuota } from './adapters/quota-snapshot.ts';
import { onHost, onPath } from './adapters/host-usage.ts';
import type { Deps } from './application/steps.ts';
import type { MachineView } from './application/sheet-types.ts';

// What a command does not use is not loaded: the web server and the steps cost about 65 of the ~110 ms the CLI took to start.
const steps = () => import('./application/steps.ts');

const RECENT_MS = 5 * 60_000;
/** A mistake in what the user typed: exit 2, with the command's own usage under it. An empty message says only that arguments are wrong. */
class Usage extends Error {}
let current: string | undefined; // the command being run, for the usage line under a Usage error
const need = (value: string | undefined) => { if (!value) throw new Usage(); return value; };
const unknown = (word: string) => {
  const guess = suggest(word);
  return new Usage(`unknown command '${word}'${guess ? `: did you mean '${guess}'?` : ''}\nfactory help lists them`);
};
const color = () => Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

/** Writes what the image holds (and the release and added tools it was made from) where `doctor` reads it. */
const recordImage = (home: string, release: { version: string } | undefined) => () =>
  writeManifest(home, { release: release?.version ?? null, layers: tagOf(localTools.added(home)), tools: imageTools(Object.keys(LOGIN_COMMAND)) });

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: OPTIONS,
  });
  const [command, first, second, third] = positionals;
  const code = resolve(new URL('..', import.meta.url).pathname);
  const rel = existsSync(join(code, 'release.json')) ? JSON.parse(readFileSync(join(code, 'release.json'), 'utf8')) : undefined;
  if (values.version || command === 'version') return void console.log(`factory ${rel?.version ?? 'from a checkout (no release)'}`);
  if (!command || command === 'help') {
    if (first && !find(first)) throw unknown(first);
    return void console.log(first ? detail(first, color()) : overview(color()));
  }
  if (!find(command) && command !== '__runs') throw unknown(command);
  current = command;
  if (values.help) return void console.log(detail(command, color()));
  if (command === 'completion') {
    if (first !== 'bash') throw new Usage('only bash is supported');
    return void process.stdout.write(bashCompletion());
  }
  const root = factoryHome(code); // the data: runs, records, logins, projects, settings
  if (command === 'home') return void console.log(root);
  if (command === '__runs') return void console.log(readdirSync(join(root, 'runs')).filter((d) => existsSync(join(root, 'runs', d, 'state.json'))).join('\n')); // for tab completion
  if (command === 'init') {
    const to = process.env.FACTORY_HOME ? resolve(process.env.FACTORY_HOME) : join(homedir(), '.dark-factory');
    const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const { ok } = init({
      node: process.versions.node, docker: (a) => sh('docker', a), git: () => { try { sh('git', ['--version']); return true; } catch { return false; } },
      hasImage: () => { try { sh('docker', ['image', 'inspect', 'dark-factory:latest']); return true; } catch { return false; } },
      build: (fromHost) => {
        mkdirSync(join(code, 'image/bin'), { recursive: true }); // the Dockerfile copies it, empty or not
        if (fromHost) execFileSync('bash', [join(code, 'scripts/build-image.sh')], { stdio: 'inherit' });
        else execFileSync('docker', ['build', '-t', 'dark-factory:latest', join(code, 'image')], { stdio: 'inherit' });
      },
      imageVersion: () => { try { return sh('docker', ['image', 'inspect', '-f', '{{index .Config.Labels "df.release"}}', 'dark-factory:latest']).trim() || undefined; } catch { return undefined; } },
      pull: (ref) => { execFileSync('docker', ['pull', ref], { stdio: 'inherit' }); execFileSync('docker', ['tag', ref, 'dark-factory:latest']); },
      layers: { added: () => localTools.added(to), labelled: localTools.labelled, build: (base, names, tag) => localTools.build(to, base, names, tag), record: recordImage(root, existsSync(join(code, 'release.json')) ? JSON.parse(readFileSync(join(code, 'release.json'), 'utf8')) : undefined) }, // where doctor reads it: root, not `to`
      say: (m) => console.log(m),
    }, { code, home: to, login: values.login, rebuild: values.rebuild,
      release: existsSync(join(code, 'release.json')) ? JSON.parse(readFileSync(join(code, 'release.json'), 'utf8')) : undefined });
    return void (process.exitCode = ok ? 0 : 1);
  }
  if (command === 'upgrade') {
    const here = existsSync(join(code, 'release.json')) ? JSON.parse(readFileSync(join(code, 'release.json'), 'utf8')) : undefined;
    if (!here?.repo) throw new Usage('upgrade works from an installed release (its release.json names the repository to ask)');
    const home = process.env.FACTORY_HOME ? resolve(process.env.FACTORY_HOME) : join(homedir(), '.dark-factory');
    const factory = (dir: string, ...args: string[]) => spawnSync(process.execPath, [join(dir, 'src/cli.js'), ...args], { stdio: 'inherit', env: { ...process.env, FACTORY_HOME: home } }).status === 0;
    const { ok } = await upgrade({
      live: () => releases.live(home), available: () => releases.available(here.repo), installed: (v) => releases.installed(home, v), dir: (v) => releases.dirOf(home, v),
      busy: () => releases.busy(home), download: (url) => releases.download(url), sha256: releases.sha256,
      unpack: (bytes, v) => releases.unpack(home, bytes, v), discard: (v) => releases.discard(home, v),
      prepare: (dir) => factory(dir, 'init', '--login') && factory(dir, 'doctor'),
      restore: () => void spawnSync(process.execPath, [process.argv[1]!, 'init', '--login'], { stdio: 'inherit', env: { ...process.env, FACTORY_HOME: home } }),
      link: (v) => releases.link(home, v), prune: (keep) => releases.prune(home, keep), shadow: () => releases.shadow(home),
      say: (m) => console.log(m),
    });
    // The page, when kept as a service, runs the code just replaced: it starts again on the new one (nothing happens if there is none).
    if (ok) spawnSync('systemctl', ['--user', 'try-restart', 'factory-ui'], { stdio: 'ignore' });
    return void (process.exitCode = ok ? 0 : 1);
  }
  if (command === 'login') {
    if (!process.stdin.isTTY) throw new Usage('login needs a real terminal: it opens the tool\'s own sign-in');
    return void (process.exitCode = login({ root, commands: LOGIN_COMMAND, prepare: privateLoginDir, available: imageHas, run: runInteractive, say: (m) => console.log(m) }, need(first)));
  }
  if (command === 'tool') {
    const release = existsSync(join(code, 'release.json')) ? JSON.parse(readFileSync(join(code, 'release.json'), 'utf8')) : undefined;
    const deps: ToolDeps = {
      allowed: ['agy'], isExecutable: localTools.isElf, store: (n, f) => localTools.store(root, n, f), drop: (n) => localTools.drop(root, n),
      added: () => localTools.added(root), labelled: localTools.labelled, build: (base, names, tag) => localTools.build(root, base, names, tag), record: recordImage(root, release),
      pull: (ref) => { execFileSync('docker', ['pull', ref], { stdio: 'inherit' }); execFileSync('docker', ['tag', ref, 'dark-factory:latest']); },
      say: (m) => console.log(m),
    };
    if (first === 'add') return void addTool(deps, release?.image, need(second), resolve(need(third)));
    if (first === 'remove') return void removeTool(deps, release?.image, need(second));
    throw new Usage();
  }
  if (command === 'migrate') {
    const to = process.env.FACTORY_HOME ? resolve(process.env.FACTORY_HOME) : join(homedir(), '.dark-factory');
    const moved = migrate(code, to);
    return void console.log(`Moved to ${to}: ${moved.join(', ')}.\nThe factory uses it from now on (set FACTORY_HOME to keep it elsewhere). The checkout's own project files can stay as examples.`);
  }
  const settings = JSON.parse(readFileSync(settingsFile(code, root), 'utf8'));
  loadKeys(root); // keys.env, for tools set to "key"
  const app = readApp(root); // <home>/github-app.json: shipping with a GitHub App instead of the user's gh login
  const forgejo = readForgejo(root); // <home>/forgejo.json: optional self-hosted Forgejo shipping
  const ghAuth = app ? appAuth(app) : null;
  const fjAuth = forgejo ? forgejoAuth(forgejo) : null;
  const hosts = ['github.com', ...(forgejo ? [forgejo.host] : [])];
  const isForgejoUrl = (url: string) => Boolean(forgejo && repoSlug(url, [forgejo.host]));
  const authForUrl = (url: string) => (isForgejoUrl(url) ? fjAuth : ghAuth);
  const refuse = (url: string) => shipRefusal(url, registered(root), hosts); // read each time: `unregister` bites at once
  // Every container gets a memory cap, so a runaway build is killed instead of the machine.
  const runContainer: RunContainer = (req) => unlimited({ memory: `${settings.limits.memoryGb ?? 6}g`, ...req });
  const rawRun: RunContainer = (req) => { if (req.network === AGENT_NETWORK) ensureEgress(join(code, 'image'), settings.egress); return runContainer(req); };
  /** What the tool installed here prints for its usage (null: it has none). The quota is the account's: see adapters/host-usage.ts. */
  const hostText = async (t: ToolName): Promise<string | null> => { const argv = USAGE_COMMAND[t]; return argv ? onHost(argv) : null; };
  /** The tool's limits now, kept for the page; null when it has none or cannot be read. */
  const windowsOf = async (t: string): Promise<Window[] | null> => {
    try {
      const text = await hostText(t as ToolName);
      if (text === null) return null;
      const windows = parseUsage(t as ToolName, text);
      try { saveQuota(root, t, windows, settings.limits.quotaReserve ?? RESERVE, new Date(), parseSignInEnd(text)); } catch { /* the page's copy never stops an attempt */ }
      return windows;
    } catch { return null; }
  };
  /** The last reading when it is under five minutes old, else a new one. */
  const recentWindows = async (t: string) => {
    const kept = readQuota(root).tools.find((k) => k.tool === t);
    return kept && Date.now() - Date.parse(kept.at) < RECENT_MS ? kept.windows : windowsOf(t);
  };
  /** A tool's limits for the forecast: 'free' when it has none to read, null when it cannot be read. */
  const readingOf = async (t: string): Promise<Reading> => USAGE_COMMAND[t as ToolName] ? windowsOf(t) : 'free';
  const deps: Deps = {
    root, run: metered(rawRun, { network: AGENT_NETWORK, reserve: settings.limits.quotaReserve ?? RESERVE, read: windowsOf, recent: recentWindows, record: (line) => appendUsage(root, line) }), remove: removeContainer, home: (tool) => prepareHome(root, tool, settings.auth?.[tool] ?? 'login'),
    say: (message) => console.log(printable(message)),
    quotaShort: (attempts) => fits({ costs: costs(readUsage(root)), reserve: settings.limits.quotaReserve ?? RESERVE, read: readingOf }, settings.roles, attempts),
    notify: (message) => { popup(message); onStop(root); },
    sync: (ghAuth || fjAuth) ? (repo, ship) => {
      const origin = existsSync(repo) ? execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8' }).trim() : (ship.url ?? '');
      const a = authForUrl(origin);
      if (a) syncRepo(repo, ship.branch, ship.url, a, refuse, hosts);
    } : undefined,
    checkShip: (repo, branch, base, exposure) => {
      const origin = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8' }).trim();
      return checkShip(repo, branch, base, exposure, authForUrl(origin), refuse, hosts);
    },
    remote: (dir) => {
      const { ship } = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
      if (forgejo && isForgejoUrl(ship.url))
        return forgejoRemote(join(dir, 'host.git'), ship.url, ship.branch, ship.workflow, forgejo, 'deploy', refuse);
      return githubRemote(join(dir, 'host.git'), ship.url, ship.branch, ship.workflow, 'gh', 'deploy', refuse, ghAuth);
    },
    settings,
  };
  const releaseJson = existsSync(join(code, 'release.json')) ? JSON.parse(readFileSync(join(code, 'release.json'), 'utf8')) : undefined;
  /** `factory doctor` without a model, as data: the image, the sign-ins and the roles. */
  const machineHealth = () => health({
    recorded: readManifest(root), now: { release: releaseJson?.version ?? null, layers: tagOf(localTools.added(root)) }, roles: deps.settings.roles, quota: readQuota(root),
    check: { unauthenticated: (t) => unauthenticated(root, t, settings.auth?.[t] ?? 'login'),
      unreadable: (t) => { const program = USAGE_COMMAND[t]?.[0]; return program && !onPath(program) ? `${program} is not on the PATH here, so its quota cannot be read and no attempt would start` : null; } },
  });
  const number = (value: string | undefined) => {
    if (value === undefined) return undefined;
    if (!(Number(value) > 0)) throw new Usage(`not a positive number: ${value}`);
    return Number(value);
  };

  // Commands that start containers need room on the disk the runs live on.
  if (['new', 'run', 'approve', 'answer', 'recheck', 'fix-test'].includes(command!)) {
    const freed = ensureRoom(root, settings.limits.minFreeGb ?? 20);
    if (freed.length) console.log(`Low on disk: pruned ${freed.length} finished runs older than 14 days.`);
  }

  // A warning, not a stop: a withdrawn model only matters once the chain is down to its last tool.
  const doctorFile = join(root, 'records/doctor.json');
  if (['new', 'run', 'approve', 'answer', 'recheck', 'fix-test'].includes(command!)) {
    let last: Stamp | null = null;
    try { last = JSON.parse(readFileSync(doctorFile, 'utf8')); } catch { /* never run */ }
    const warning = staleness(last, settings.roles);
    if (warning) console.log(`Warning: ${warning}`);
  }

  // Every command that changes a run holds it; `new` takes it once the run exists.
  const holds = ['approve', 'run', 'answer', 'fix-test', 'ship', 'rollback', 'verdict', 'try', 'recheck'].includes(command!);
  const release = holds && existsSync(runDir(root, need(first))) ? takeLock(runDir(root, first!)) : () => {};
  try { switch (command) {
    case 'new': await (await steps()).createRun(deps, need(first), need(second), values.project); break;
    case 'approve': {
      const dir = runDir(root, need(first));
      await (await steps()).approve(deps, dir);
      if (values.run && ['building', 'verifying'].includes(loadState(dir).phase)) await (await steps()).drive(deps, dir);
      break;
    }
    case 'run': await (await steps()).drive(deps, runDir(root, need(first))); break;
    case 'answer': {
      const rulings = values.rule && Object.fromEntries(values.rule.map((rule) => {
        const match = /^(\d+)=(pass|fail)$/.exec(rule);
        if (!match) throw new Usage(`--rule takes ID=pass or ID=fail, not ${rule}`);
        return [Number(match[1]), match[2] as 'pass' | 'fail'];
      }));
      await (await steps()).answer(deps, runDir(root, need(first)), need(second), {
        addRuns: number(values['add-runs']), addHours: number(values['add-hours']), rulings, redefine: values.redefine,
      });
      break;
    }
    case 'recheck': await (await steps()).recheck(deps, runDir(root, need(first))); break;
    case 'fix-test': await (await steps()).fixTest(deps, runDir(root, need(first)), need(second)); break;
    case 'register': {
      const target = values.forge ?? (app ? 'github' : forgejo ? 'forgejo' : 'github');
      if (target !== 'github' && target !== 'forgejo') throw new Usage(`--forge must be github or forgejo, not ${target}`);
      if (target === 'forgejo') {
        if (!forgejo || !fjAuth) throw new Usage('register --forge forgejo needs <home>/forgejo.json');
        register({ root, installed: () => forgejoRepos(forgejo), registered: () => registered(root), save: (l) => saveRegistered(root, l),
          repoOf: (n) => repoOf(root, code, n), clone: (repo, branch, url) => syncRepo(repo, branch, url, fjAuth, refuse, hosts), say: deps.say, remoteBase: forgejo.url },
          need(first), { name: values.project, branch: values.branch, workflow: values.workflow });
      } else {
        if (!app || !ghAuth) throw new Usage('register needs the GitHub App: see "Credentials" in the README');
        register({ root, installed: () => installedRepos(app), registered: () => registered(root), save: (l) => saveRegistered(root, l),
          repoOf: (n) => repoOf(root, code, n), clone: (repo, branch, url) => syncRepo(repo, branch, url, ghAuth, refuse, hosts), say: deps.say },
          need(first), { name: values.project, branch: values.branch, workflow: values.workflow });
      }
      break;
    }
    case 'unregister': unregister({ registered: () => registered(root), save: (l) => saveRegistered(root, l), say: deps.say }, need(first)); break;
    case 'ship': await (await steps()).shipNow(deps, runDir(root, need(first)), values.project); break;
    case 'stop': await (await steps()).stopRun(deps, runDir(root, need(first))); break; // takes the run itself, after ending whoever has it
    case 'rollback': await (await steps()).rollbackRun(deps, runDir(root, need(first))); break;
    case 'ui': {
      const port = number(values.port) ?? 4300;
      // The newest release is asked of GitHub at most every half hour, and a failure is remembered for five minutes: the page polls.
      let newest: { at: number; version: string | null } | undefined;
      const machineView = async (): Promise<MachineView> => {
        if (releaseJson?.repo && (!newest || Date.now() - newest.at > (newest.version ? 30 : 5) * 60_000))
          newest = { at: Date.now(), version: await releases.latestVersion(releaseJson.repo).catch(() => null) };
        return { version: releaseJson?.version ?? null, latest: newest?.version ?? null, health: machineHealth() };
      };
      const token = values['keep-key'] ? (await import('./adapters/ui-key.ts')).keptKey(root) : randomBytes(32).toString('hex');
      const { createServer } = await import('./web/server.ts'), { beginner, starter } = await import('./web/start.ts');
      // On the tailnet the page listens on this machine's Tailscale address only: not the LAN, not localhost.
      const net = values.tailscale ? (await import('./adapters/tailscale.ts')).readTailnet() : undefined;
      const server = createServer({ root, token, code, start: starter(root, code), begin: beginner(root, code), dist: join(code, 'ui/dist/browser'), hosts: net?.names, machine: machineView });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, net?.ip ?? '127.0.0.1', resolve);
      });
      console.log(`The factory's page: http://${net ? net.names.at(-1) : '127.0.0.1'}:${port}/#k=${token}\nThe link is the key: do not share it${net ? '; it works from any device on your tailnet that can reach this machine' : ''}. ${values['keep-key'] ? 'The key is kept in ' + join(root, 'ui-key') + ', so this link works after a restart.' : ''} Ctrl-C stops the page, not the runs.`);
      break;
    }
    case 'doctor': {
      if (!values.probe) { // no model is asked: the image, the sign-ins and the roles
        const h = machineHealth();
        if (h.image) { console.log(`FAIL image     ${h.image}`); process.exitCode = 1; break; }
        for (const t of h.tools) console.log(`${t.ready ? 'ok  ' : 'FAIL'} ${t.tool.padEnd(9)} ${t.detail}`);
        for (const problem of h.problems) console.log(`! ${problem}`);
        for (const warning of h.warnings) console.log(`! ${warning}`); // what the last reading said: doctor reads no network
        if (!h.problems.length) console.log('Nothing asked of any model. "factory doctor --probe" asks each one a question (it spends quota).');
        if (h.blocked) process.exitCode = 1;
        break;
      }
      const { probes, problems } = await doctor({ ...deps, say: () => {} }, deps.settings.roles); // the verdict is the output, not each attempt
      for (const p of probes) console.log(`${p.ok ? 'ok  ' : 'FAIL'} ${p.role.padEnd(8)} ${p.pick.tool} ${p.pick.model}${p.ok ? ` (${Math.round(p.ms / 1000)}s)` : `: ${plainReason(p.reason)}`}`);
      for (const problem of problems) console.log(`! ${problem}`);
      mkdirSync(join(root, 'records'), { recursive: true });
      writeFileSync(doctorFile, JSON.stringify(stamp(deps.settings.roles, { probes, problems })));
      if (problems.some((p) => p.includes('no tool works'))) process.exitCode = 1;
      break;
    }
    case 'quota': {
      const tools = [...new Set(Object.values(deps.settings.roles).flatMap((picks) => picks.map((p) => p.tool)))];
      const readings = await quota({ unready: () => null, read: hostText }, tools); // readable whether or not the factory has its own login
      for (const r of readings) if (r.windows.length) saveQuota(root, r.tool, r.windows, settings.limits.quotaReserve ?? RESERVE, new Date(), r.signIn);
      for (const line of lines(readings)) console.log(line);
      const spent = costLines(costs(readUsage(root)));
      if (spent.length) { console.log('\nSpent per attempt, measured:'); for (const line of spent) console.log(line); }
      break;
    }
    case 'prune': {
      const days = number(values.days) ?? 14, gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
      const done = prune(root, { days, dry: values['dry-run'] });
      for (const p of done) console.log(`${p.run}  ${gb(p.bytes)}`);
      console.log(`${values['dry-run'] ? 'Would free' : 'Freed'} ${gb(done.reduce((n, p) => n + p.bytes, 0))} from ${done.length} finished runs older than ${days} days.`);
      break;
    }
    case 'try': await tryBuild({ root, run: runContainer, remove: removeContainer, say: deps.say }, runDir(root, need(first))); break;
    case 'untry': untry({ root, remove: removeContainer }); break;
    case 'record': {
      const view = recordView(root), { star } = view;
      console.log(`North star: ${star.clean} clean ships of ${star.approved} approved goals. Wrong ships: ${star.wrong}. Waiting for your verdict: ${star.awaitingVerdict}. Shipped without any verdict: ${star.unjudged}.`);
      console.table(summary(readRecord(root)));
      console.table(view.runs.map((r) => ({ run: r.id, phase: r.phase, touches: r.touches, 'after approval': r.afterApproval ?? '-', 'active min': r.activeMin })));
      break;
    }
    case 'verdict':
      if (second !== 'yes' && second !== 'no') throw new Usage();
      (await steps()).verdict(deps, runDir(root, need(first)), second);
      break;
    default: throw new Usage();
  } } finally { release(); }
}

main().catch((error) => {
  const mistake = error instanceof Usage || String(error.code).startsWith('ERR_PARSE_ARGS');
  const said = error instanceof Usage ? error.message : String(error.message).split('. ')[0]; // parseArgs adds advice about `--` that does not help here
  const hint = mistake && find(current) ? `\n\nUsage: ${usage(current!)}\nfactory help ${current} for more` : '';
  console.error(printable(mistake ? `factory: ${said || 'wrong arguments'}${hint}` : `factory: ${error.message}`));
  process.exitCode = mistake ? 2 : 1;
});
