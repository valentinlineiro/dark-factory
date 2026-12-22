// Signs one tool in, into its own home under <data home>/logins/<tool>/, the one a run starts from a copy of.
import { join } from 'node:path';

export interface LoginDeps {
  root: string;
  /** What each tool runs to sign in; a tool not listed cannot be signed in. */
  commands: Record<string, string[]>;
  /** Makes the folder (and the ones above it inside the data home) private to the user. */
  prepare: (dir: string) => void;
  /** Whether the agent image has the program (the image of a release has no `agy`). */
  available: (program: string) => boolean;
  /** Runs the command in the agent image with the folder as the tool's home; the exit code. */
  run: (dir: string, argv: string[]) => number;
  say: (message: string) => void;
}

export function login(deps: LoginDeps, tool: string): number {
  if (!Object.hasOwn(deps.commands, tool)) throw new Error(`no such tool: ${tool} (${Object.keys(deps.commands).join(', ')})`);
  const argv = deps.commands[tool]!;
  if (!deps.available(argv[0]!)) throw new Error(`${tool} is not in the agent image (${tool === 'agy' ? 'Antigravity has no public installer: only an image built on a machine that has it carries it' : 'run factory init --rebuild'})`);
  const dir = join(deps.root, 'logins', tool);
  deps.prepare(dir);
  const code = deps.run(dir, argv);
  deps.say(code === 0 ? `Done. Check it with: factory doctor` : `${tool} exited with ${code}: the login may not be complete.`);
  return code;
}
