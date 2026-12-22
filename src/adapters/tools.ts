// How each agent CLI is started, and what of its login survives a run.
import { cpSync, lstatSync, mkdtempSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { removeContainersUsing } from './docker.ts';

export type ToolName = 'claude' | 'agy' | 'opencode';

/** What signs each tool in, inside the agent image. `agy` signs in on its first interactive start: quit once it has. */
export const LOGIN_COMMAND: Record<ToolName, string[]> = {
  claude: ['claude', 'auth', 'login'],
  agy: ['agy'],
  opencode: ['opencode', 'auth', 'login', '--standalone'],
};

/** What prints a tool's remaining quota, or null when it has none to print. None of these asks a model. */
export const USAGE_COMMAND: Record<ToolName, string[] | null> = {
  claude: ['claude', '-p', '/usage'],
  agy: ['agy', 'usage'],
  opencode: null, // `opencode stats` is only what was spent here, not what is left
};

/** 'read' roles also get read-only mounts: that, not these flags, is the guarantee. */
export function toolCommand(tool: ToolName, model: string, prompt: string, images: string[], access: 'read' | 'write'): string[] {
  const write = access === 'write';
  switch (tool) {
    case 'claude':
      // Read roles run without skip-permissions: print mode then refuses reads outside the
      // working folder, which keeps the login out of reach. --tools is variadic: keep it last.
      return ['claude', '-p', prompt, '--model', model, '--strict-mcp-config',
        ...(write ? ['--dangerously-skip-permissions'] : ['--tools', 'Read,Glob,Grep'])];
    case 'agy':
      return ['agy', '-p', prompt, '--model', model, ...(write ? ['--dangerously-skip-permissions'] : [])];
    case 'opencode':
      // Without the rules file OpenCode reads its own login when asked to.
      return [...(write ? [] : ['env', 'OPENCODE_CONFIG=/etc/dark-factory/opencode-read.json']),
        'opencode', 'run', '--standalone', ...(write ? ['--auto'] : []), '-m', model,
        ...images.flatMap((i) => ['-f', i]), '--', prompt];
  }
}

// Files a tool may refresh during a run. Everything else it writes is thrown away,
// so one run cannot plant settings, hooks or memory for the next.
const CREDENTIALS: Record<ToolName, string[]> = {
  claude: ['.claude/.credentials.json'],
  agy: ['.gemini/antigravity-cli/antigravity-oauth-token-unified'], // agy 1.6.1; before it, ...-oauth-token,
  opencode: [], // its login is a row in a database: see refreshOpencode
};

const OPENCODE_DB = '.local/share/opencode/opencode.db';

/** Copies refreshed token values back into rows that already exist. Nothing is added. */
function refreshOpencode(from: string, to: string): void {
  if (!safeFile(from, OPENCODE_DB) || !safeFile(to, OPENCODE_DB)) return;
  let source: DatabaseSync | undefined, target: DatabaseSync | undefined;
  try {
    source = new DatabaseSync(join(from, OPENCODE_DB));
    target = new DatabaseSync(join(to, OPENCODE_DB));
    const update = target.prepare('update credential set value = ? where id = ?');
    for (const row of source.prepare('select id, value from credential').all()) update.run(row.value, row.id);
  } catch (error) {
    console.warn(`factory: could not keep opencode's refreshed login: ${(error as Error).message}`);
  } finally {
    source?.close();
    target?.close();
  }
}

/** A regular file reached through real directories only: the whole chain is container-written. */
function safeFile(base: string, relative: string): boolean {
  const parts = relative.split('/');
  try {
    return parts.every((_, i) => {
      const stat = lstatSync(join(base, ...parts.slice(0, i + 1)));
      return i === parts.length - 1 ? stat.isFile() : stat.isDirectory();
    });
  } catch { return false; }
}

const live = new Map<string, () => void>(); // login copies not yet put away, by folder
let guarded = false;

/** `factory stop` ends a factory mid-step: its copies of a login must not stay behind. */
function putAwayWhenTerminated(): void {
  if (guarded) return;
  guarded = true;
  process.once('SIGTERM', () => {
    for (const [path, dispose] of live) try {
      removeContainersUsing(path); // an agent still running could be halfway through writing its login
      dispose();
    } catch { /* the rest still go */ }
    process.kill(process.pid, 'SIGTERM'); // nothing listens now: die of it, as asked
  });
}

/** Host variables each tool reads its key from. agy has no key mode: Antigravity signs in with an account. */
export const KEY_ENV: Record<ToolName, string[]> = {
  claude: ['ANTHROPIC_API_KEY'],
  agy: [],
  // opencode reads whichever provider's key its model names: OpenCode, Anthropic, OpenAI, Google, OpenRouter.
  opencode: ['OPENCODE_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENROUTER_API_KEY'],
};
export type Auth = 'login' | 'key';

/** Why a tool cannot authenticate, as what to do, or null: a login holding its credential file, or at least one of its key variables. */
export function unauthenticated(root: string, tool: ToolName, auth: Auth = 'login', env: NodeJS.ProcessEnv = process.env): string | null {
  if (auth === 'key') {
    const { missing } = keyUse(tool, env);
    return missing ?? null;
  }
  const login = join(root, 'logins', tool), files = tool === 'opencode' ? [OPENCODE_DB] : CREDENTIALS[tool];
  return files.every((f) => safeFile(login, f)) ? null : `not signed in: run factory login ${tool}`;
}

/** Which of the tool's key variables are set, or why none can be used. */
export function keyUse(tool: ToolName, env: NodeJS.ProcessEnv): { secretEnv: string[]; missing?: string } {
  if (!KEY_ENV[tool].length) return { secretEnv: [], missing: `${tool} has no API-key mode: set its auth to "login"` };
  const secretEnv = KEY_ENV[tool].filter((name) => env[name]);
  return secretEnv.length ? { secretEnv } : { secretEnv, missing: `no key: set ${KEY_ENV[tool].join(' or ')}` };
}

/** What one run of a tool starts with: a copy of its login, or, in key mode, an empty home and the key by name. */
export function prepareHome(root: string, tool: ToolName, auth: Auth = 'login', env: NodeJS.ProcessEnv = process.env):
  { path: string; dispose: () => void; secretEnv?: string[]; missing?: string } {
  if (auth === 'key') {
    const path = mkdtempSync(join(tmpdir(), `df-home-${tool}-`));
    putAwayWhenTerminated();
    const dispose = () => { live.delete(path); rmSync(path, { recursive: true, force: true }); };
    live.set(path, dispose);
    return { path, dispose, ...keyUse(tool, env) };
  }
  const login = join(root, 'logins', tool);
  mkdirSync(login, { recursive: true });
  const path = mkdtempSync(join(tmpdir(), `df-home-${tool}-`));
  cpSync(login, path, { recursive: true, verbatimSymlinks: true });
  putAwayWhenTerminated();
  const home = {
    path,
    dispose() {
      live.delete(path);
      if (tool === 'opencode') refreshOpencode(path, login);
      for (const file of CREDENTIALS[tool]) {
        if (!safeFile(path, file)) continue;
        mkdirSync(dirname(join(login, file)), { recursive: true });
        copyFileSync(join(path, file), join(login, file));
      }
      rmSync(path, { recursive: true, force: true });
    },
  };
  live.set(path, home.dispose);
  return home;
}
