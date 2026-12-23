// What a tool installed on this machine prints for its usage. The quota belongs to the account, so the host's own sign-in
// (the same account the factory uses) reports the same numbers, without a container and without a second copy of a login.
import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// Only what a tool needs to find its own sign-in. Never the environment of the factory: keys.env may have put an API key in it,
// and a tool that sees one reports (and bills) that instead of the subscription.
const KEEP = ['PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'TERM', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'];

export function onHost(argv: string[], timeoutMs = 30_000): Promise<string> {
  const env = Object.fromEntries(KEEP.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]!]])));
  return new Promise((resolve, reject) => {
    execFile(argv[0]!, argv.slice(1), { env, cwd: tmpdir(), timeout: timeoutMs, maxBuffer: 1_000_000, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (!error) return resolve(stderr + stdout); // a tool says some things on stderr (claude: when its sign-in is about to end)
      const code = (error as NodeJS.ErrnoException).code;
      const why = code === 'ENOENT' ? `${argv[0]} not found on the PATH of this process`
        : code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'its output was far longer than a usage report'
        : error.killed ? 'timed out' : `exit ${code}: ${(stdout + stderr).trim()}`;
      reject(new Error(why));
    });
  });
}

/** Whether the program is on the PATH the tool would be found by (no process is started). */
export function onPath(program: string, path = process.env.PATH ?? ''): boolean {
  return path.split(delimiter).some((dir) => { try { accessSync(join(dir || '.', program), constants.X_OK); return true; } catch { return false; } });
}
