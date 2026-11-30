// How each agent CLI is started, and what of its login survives a run.
import { cpSync, lstatSync, mkdtempSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export type ToolName = 'claude' | 'agy' | 'opencode';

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
      return ['opencode', 'run', '--standalone', ...(write ? ['--auto'] : []), '-m', model,
        ...images.flatMap((i) => ['-f', i]), '--', prompt];
  }
}

// Files a tool may refresh during a run. Everything else it writes is thrown away,
// so one run cannot plant settings, hooks or memory for the next.
const CREDENTIALS: Record<ToolName, string[]> = {
  claude: ['.claude/.credentials.json'],
  agy: ['.gemini/antigravity-cli/antigravity-oauth-token'],
  opencode: ['.local/share/opencode/auth.json'],
};

const regularFile = (path: string) => {
  try { return lstatSync(path).isFile(); } catch { return false; }
};

/** A copy of the tool's login for one run. */
export function prepareHome(root: string, tool: ToolName): { path: string; dispose: () => void } {
  const login = join(root, 'logins', tool);
  mkdirSync(login, { recursive: true });
  const path = mkdtempSync(join(tmpdir(), `df-home-${tool}-`));
  cpSync(login, path, { recursive: true, verbatimSymlinks: true });
  return {
    path,
    dispose() {
      for (const file of CREDENTIALS[tool]) {
        const from = join(path, file);
        // The parent chain is container-written too: refuse any link on the way.
        const parts = file.split('/');
        const linked = parts.slice(0, -1).some((_, i) => {
          try { return lstatSync(join(path, ...parts.slice(0, i + 1))).isSymbolicLink(); } catch { return true; }
        });
        if (linked || !regularFile(from)) continue;
        mkdirSync(dirname(join(login, file)), { recursive: true });
        copyFileSync(from, join(login, file));
      }
      rmSync(path, { recursive: true, force: true });
    },
  };
}
