// `factory quota`: how much of each subscription is left, asked of the tools themselves (no model is called).
import { parseAgyUsage, parseClaudeUsage, parseSignInEnd, signInWarning, type SignInEnd, type Window } from '../domain/quota.ts';
import type { ToolName } from '../adapters/tools.ts';
import type { Cost } from '../domain/usage.ts';

export interface Reading { tool: ToolName; windows: Window[]; note?: string; signIn?: SignInEnd }
export interface QuotaDeps {
  /** What each tool prints for its usage, run with its own login; null when the tool has no way to say (opencode). */
  read: (tool: ToolName) => Promise<string | null>;
  /** Why the tool cannot be asked (not signed in), or null. */
  unready: (tool: ToolName) => string | null;
}

const PARSE: Record<ToolName, (text: string) => Window[]> = { claude: parseClaudeUsage, agy: parseAgyUsage, opencode: () => [] };
/** The limits a tool's usage output states; throws when it says nothing this can read. */
export const parseUsage = (tool: ToolName, text: string): Window[] => PARSE[tool](text);

export const quota = (deps: QuotaDeps, tools: ToolName[]): Promise<Reading[]> => Promise.all(tools.map(async (tool): Promise<Reading> => {
  const why = deps.unready(tool);
  if (why) return { tool, windows: [], note: why };
  try { // each reading is a few seconds of network, so they run together; the answer keeps the order of `tools`
    const text = await deps.read(tool);
    if (text === null) return { tool, windows: [], note: 'no quota to read: its usage is not metered here' };
    const signIn = parseSignInEnd(text);
    return { tool, windows: parseUsage(tool, text), ...(signIn && { signIn }) };
  } catch (error) { return { tool, windows: [], note: `unknown: ${(error as Error).message.split('\n')[0]!.slice(0, 120)}` }; }
}));

/** One line per limit; a tool with nothing to show gets one line saying why. */
export function lines(readings: Reading[]): string[] {
  const wide = Math.max(20, ...readings.flatMap((r) => r.windows.map((w) => w.scope.length)));
  return readings.flatMap((r) => [...(r.windows.length
    ? r.windows.map((w) => `${r.tool.padEnd(9)} ${w.scope.padEnd(wide)} ${w.window.padEnd(9)} ${w.left === null ? 'off'.padStart(4) : `${w.left}%`.padStart(4)}${w.left === null ? '' : ' left'}${w.resets ? `  resets ${w.resets}` : ''}`)
    : [`${r.tool.padEnd(9)} ${r.note}`]), ...(r.signIn ? [`! ${signInWarning(r.tool, r.signIn)}`] : [])]);
}

/** What an attempt has cost so far, by tool and role, for the same screen. */
export function costLines(costs: Cost[]): string[] {
  return costs.map((c) => `${c.tool.padEnd(9)} ${c.role.padEnd(9)} ${c.scope.padEnd(20)} ${c.window.padEnd(9)} ${c.mean.toFixed(2).padStart(6)}% per attempt  (${c.attempts} measured)`);
}
