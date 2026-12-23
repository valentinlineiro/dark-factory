// `factory doctor` without a model, as data: the terminal prints it and the page shows it, so they cannot disagree.
import { check, seen, type CheckDeps, type Manifest } from './check.ts';
import type { Pick } from './agent.ts';
import type { HealthView, QuotaView } from './sheet-types.ts';
import { signInWarning } from '../domain/quota.ts';
import type { Role } from '../domain/run.ts';

export interface HealthDeps {
  /** What `init` recorded about the image, and what the release and added tools are now. */
  recorded: Manifest | null; now: { release: string | null; layers: string };
  check: Omit<CheckDeps, 'inImage'>; roles: Record<Role, Pick[]>; quota: QuotaView;
}

export function health(d: HealthDeps): HealthView {
  const image = seen(d.recorded, d.now);
  if ('why' in image) return { image: image.why, tools: [], problems: [], warnings: [], blocked: true };
  const { tools, problems } = check({ ...d.check, inImage: (t) => image.tools.includes(t) }, d.roles);
  const warnings = d.quota.tools.flatMap((k) => (k.signIn ? [signInWarning(k.tool, k.signIn, k.at)] : []));
  return { image: null, tools, problems, warnings, blocked: problems.some((p) => p.includes('no tool is ready') || p.includes('outside the builder')) };
}
