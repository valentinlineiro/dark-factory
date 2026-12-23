// What a subscription still allows, read from the tools' own usage output. Pure: no files, containers or agents.
// A reading that cannot be understood is an error, never "100% left": a guess would spend someone's quota.

export interface Window {
  /** What the limit covers: 'all models' for Claude, the model group for agy. */
  scope: string;
  /** 'five-hour' or 'weekly'. */
  window: string;
  /** Percent still available, 0 to 100; null when the window is switched off. */
  left: number | null;
  /** When it resets, in the tool's own words. */
  resets: string | null;
}

/** When a sign-in stops working: the tool says "Warning: this sign-in ends between 2026-12-26 and 2026-12-29" once it is near (dates, not instants). */
export interface SignInEnd { from: string; to: string }
export function parseSignInEnd(text: string): SignInEnd | null {
  const found = /this sign-in ends between (\d{4}-\d{2}-\d{2}) and (\d{4}-\d{2}-\d{2})/.exec(text);
  return found ? { from: found[1]!, to: found[2]! } : null;
}

/** What to tell the person; `at` is when the tool said it, so a warning kept from before a new sign-in can be told apart. */
export const signInWarning = (tool: string, end: SignInEnd, at?: string): string =>
  `${tool}: the sign-in ends between ${end.from} and ${end.to}${at ? ` (said ${at.slice(0, 10)})` : ''}: run ${tool} auth login before then`;

/** `claude -p /usage`: "Current session: 7% used · … · resets Dec 22, 6:50pm (Europe/Madrid)" and the same for the week. */
export function parseClaudeUsage(text: string): Window[] {
  const found = [...text.matchAll(/^Current (session|week)(?: \(([^)]*)\))?: (\d+)% used\b.*?(?:resets (.+?))?\s*$/gm)];
  if (!found.length) throw new Error('claude /usage said nothing this can read');
  return found.map(([, kind, scope, used, resets]) => ({
    scope: scope ?? 'all models', window: kind === 'session' ? 'five-hour' : 'weekly',
    left: Math.max(0, 100 - Number(used)), resets: resets ?? null,
  }));
}

/** `agy usage`: one tab-separated line per limit: "Gemini Models<TAB>Weekly Limit Remaining<TAB>0%<TAB>2026-12-23T08:31:25Z". */
export function parseAgyUsage(text: string): Window[] {
  const found = text.split('\n').map((l) => l.split('\t')).filter((c) => c.length >= 3 && /limit remaining/i.test(c[1]!));
  if (!found.length) throw new Error('agy usage said nothing this can read');
  return found.map(([scope, label, left, resets]) => ({
    scope: scope!.trim(), window: /five hour/i.test(label!) ? 'five-hour' : /weekly/i.test(label!) ? 'weekly' : label!.trim(),
    left: /^\d+%$/.test(left!.trim()) ? Number.parseInt(left!, 10) : null, resets: resets?.trim() || null,
  }));
}
