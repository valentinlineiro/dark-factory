// What the command line says about itself: one table feeds the overview, `help <command>`, the error hints and tab completion.
export interface Command {
  name: string; group: 'Runs' | 'Look' | 'Machine'; args: string; summary: string;
  /** Option names (keys of OPTIONS) the command takes. */
  options?: string[];
  /** What each positional completes to: 'run' for a run id, or the fixed words. */
  positional?: ('run' | string[])[];
  examples?: string[];
}

/** What each option means; `value` is how it shows in usage ('' for a flag). */
export const OPTION_HELP: Record<string, { value: string; text: string }> = {
  project: { value: '<name>', text: 'the registered project to use, when the folder name is not it' },
  'add-runs': { value: 'N', text: 'allow N more agent runs' },
  'add-hours': { value: 'H', text: 'allow H more hours' },
  rule: { value: 'ID=pass|fail', text: 'rule on a criterion yourself (repeatable)' },
  redefine: { value: '', text: 'send "done" back to the definer instead of building' },
  run: { value: '', text: 'start building right after approving' },
  port: { value: 'N', text: 'port for the page (default 4300)' },
  days: { value: 'N', text: 'only runs older than N days (default 14)' },
  'dry-run': { value: '', text: 'list what would go, delete nothing' },
  branch: { value: '<name>', text: 'branch to ship to (default main)' },
  workflow: { value: '<file>', text: 'deploy workflow to watch (default deploy.yml)' },
  forge: { value: 'github|forgejo', text: 'forge to register on (default github, or forgejo when only forgejo.json is set)' },
  login: { value: '', text: 'also sign in to the tools' },
  rebuild: { value: '', text: 'build the image again even if it is current' },
  probe: { value: '', text: 'ask each model for real (spends quota)' },
  'keep-key': { value: '', text: 'keep the page\'s key in ~/.dark-factory/ui-key, so the link survives a restart (for a service)' },
  tailscale: { value: '', text: 'serve on this machine\'s Tailscale address instead of localhost, for your other devices' },
};

const RUN: Command['positional'] = ['run'];
export const COMMANDS: Command[] = [
  { name: 'new', group: 'Runs', args: '<repo> "<goal>"', summary: 'start a run: the factory defines "done" for the goal', options: ['project'], examples: ['factory new piano-coach "show the bars where the same mistake repeats"'] },
  { name: 'approve', group: 'Runs', args: '<run>', summary: 'accept "done" and its tests; building starts', options: ['run'], positional: RUN },
  { name: 'run', group: 'Runs', args: '<run>', summary: 'build and check, unattended, until a preview or a question', positional: RUN },
  { name: 'answer', group: 'Runs', args: '<run> "<text>"', summary: 'answer the factory\'s question, or send "done" back', options: ['add-runs', 'add-hours', 'rule', 'redefine'], positional: RUN, examples: ['factory answer r12 "yes, keep the old layout" --add-runs 4'] },
  { name: 'recheck', group: 'Runs', args: '<run>', summary: 'check the run again without building', positional: RUN },
  { name: 'fix-test', group: 'Runs', args: '<run> "<what is wrong>"', summary: 'tell the definer a test is faulty', positional: RUN },
  { name: 'verdict', group: 'Runs', args: '<run> yes|no', summary: 'say whether what shipped was right', positional: ['run', ['yes', 'no']] },
  { name: 'ship', group: 'Runs', args: '<run>', summary: 'ship what the factory would not, or resume a ship that stopped', options: ['project'], positional: RUN },
  { name: 'rollback', group: 'Runs', args: '<run>', summary: 'undo a push', positional: RUN },
  { name: 'stop', group: 'Runs', args: '<run>', summary: 'end the work and the run for good (not while it is shipping)', positional: RUN },
  { name: 'try', group: 'Runs', args: '<run>', summary: 'serve the run\'s build to look at it', positional: RUN },
  { name: 'untry', group: 'Runs', args: '', summary: 'stop what `try` serves' },
  { name: 'record', group: 'Look', args: '', summary: 'clean ships, confidence against what happened, touches and time per run' },
  { name: 'quota', group: 'Look', args: '', summary: 'what is left of each tool\'s limits' },
  { name: 'ui', group: 'Look', args: '', summary: 'open the page', options: ['port', 'tailscale', 'keep-key'] },
  { name: 'doctor', group: 'Machine', args: '', summary: 'check the image, the sign-ins and the roles (no model is asked)', options: ['probe'] },
  { name: 'init', group: 'Machine', args: '', summary: 'check the machine and prepare the image', options: ['login', 'rebuild'] },
  { name: 'upgrade', group: 'Machine', args: '', summary: 'install the latest release, check it, switch to it' },
  { name: 'login', group: 'Machine', args: 'claude|agy|opencode', summary: 'sign in to a tool in a terminal', positional: [['claude', 'agy', 'opencode']] },
  { name: 'tool', group: 'Machine', args: 'add|remove agy [<path-to-binary>]', summary: 'add or remove a tool binary you installed yourself', positional: [['add', 'remove'], ['agy']] },
  { name: 'register', group: 'Machine', args: '<owner/repo>', summary: 'let the factory ship to a repo on GitHub or Forgejo', options: ['project', 'branch', 'workflow', 'forge'] },
  { name: 'unregister', group: 'Machine', args: '<owner/repo>', summary: 'stop shipping to a repo' },
  { name: 'home', group: 'Machine', args: '', summary: 'print where the factory keeps its data' },
  { name: 'migrate', group: 'Machine', args: '', summary: 'move the data out of the checkout into the home folder' },
  { name: 'prune', group: 'Machine', args: '', summary: 'delete finished runs\' working files', options: ['days', 'dry-run'] },
  { name: 'completion', group: 'Machine', args: 'bash', summary: 'print the tab-completion script', positional: [['bash']], examples: ['factory completion bash > ~/.local/share/bash-completion/completions/factory'] },
  { name: 'help', group: 'Machine', args: '[<command>]', summary: 'this text, or one command in detail' },
];

export const names = (): string[] => COMMANDS.map((c) => c.name);
export const find = (name: string | undefined) => COMMANDS.find((c) => c.name === name);

const bold = (on: boolean, text: string) => (on ? `\x1b[1m${text}\x1b[22m` : text);
const optionUsage = (key: string) => { const o = OPTION_HELP[key]!; return `--${key}${o.value ? ` ${o.value}` : ''}`; };

/** One command's usage line, with its options. */
export const usage = (name: string): string => {
  const c = find(name)!;
  return ['factory', c.name, c.args, ...(c.options ?? []).map((k) => `[${optionUsage(k)}]`)].filter(Boolean).join(' ');
};

export function overview(color: boolean): string {
  const width = Math.max(...COMMANDS.map((c) => c.name.length)) + 2;
  const groups = ['Runs', 'Look', 'Machine'].map((g) => [`${bold(color, g)}`,
    ...COMMANDS.filter((c) => c.group === g).map((c) => `  ${bold(color, c.name.padEnd(width))}${c.summary}`)].join('\n'));
  return [`${bold(color, 'Usage:')} factory <command> [options]`, ...groups,
    'factory help <command>   one command in detail\nfactory --version\nfactory completion bash   tab completion'].join('\n\n');
}

export function detail(name: string, color: boolean): string {
  const c = find(name)!;
  const options = (c.options ?? []).map((k) => `  ${optionUsage(k).padEnd(24)}${OPTION_HELP[k]!.text}`);
  return [`${bold(color, 'Usage:')} ${usage(name)}`, c.summary[0]!.toUpperCase() + c.summary.slice(1) + '.',
    ...(options.length ? [`${bold(color, 'Options:')}\n${options.join('\n')}`] : []),
    ...(c.examples ? [`${bold(color, 'Example:')}\n${c.examples.map((e) => `  ${e}`).join('\n')}`] : [])].join('\n\n');
}

const distance = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!;
      row[j] = Math.min(above + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length]!;
};

/** The command a mistyped word most likely meant: a prefix of one, or within two edits. Never run for the user. */
export function suggest(word: string): string | undefined {
  const all = names();
  const prefixed = all.filter((n) => n.startsWith(word));
  if (word && prefixed.length === 1) return prefixed[0];
  const close = all.map((n) => ({ n, d: distance(word, n) })).filter((x) => x.d <= 2).sort((x, y) => x.d - y.d)[0];
  return close?.n;
}

/** The bash completion: commands, then each command's options and positionals. Run ids come from `factory __runs`. */
export function bashCompletion(): string {
  const arm = (c: Command) => {
    const positional = (c.positional ?? []).map((p, i) =>
      `${i === 0 ? '' : '          '}[ $n -eq ${i + 1} ] && words=${p === 'run' ? '"$(factory __runs 2>/dev/null)"' : `'${p.join(' ')}'`}`);
    const flags = (c.options ?? []).map((k) => `--${k}`).join(' ');
    return `    ${c.name}) ${positional.length ? `${positional.join('\n')}\n          ` : ''}[[ $cur == -* ]] && words='${flags}';;`;
  };
  return `# factory tab completion: factory completion bash > ~/.local/share/bash-completion/completions/factory
_factory() {
  local cur=\${COMP_WORDS[COMP_CWORD]} cmd=\${COMP_WORDS[1]} n=$((COMP_CWORD - 1)) words=
  if [ $COMP_CWORD -eq 1 ]; then words='${names().join(' ')}'
  elif [ "$cmd" = help ]; then [ $n -eq 1 ] && words='${names().join(' ')}'
  else
    case $cmd in
${COMMANDS.filter((c) => c.name !== 'help').map(arm).join('\n')}
    esac
  fi
  COMPREPLY=($(compgen -W "$words" -- "$cur"))
}
complete -F _factory factory
`;
}
