// The north star: goals that ship clean. A clean ship is approved once, then shipped without the user
// touching it again, and later confirmed `yes`. A change that was rolled back or answered `no` is a wrong ship.

export interface RunFacts {
  phase: string;
  /** Times the user was needed after approving; null when the run was never approved. */
  afterApproval: number | null;
  verdict: 'yes' | 'no' | null;
  rolledBack: boolean;
}
/** awaitingVerdict: would be clean with a yes. unjudged: every shipped change without a verdict, touched or not. */
export interface Star { approved: number; clean: number; wrong: number; awaitingVerdict: number; unjudged: number }

export function northStar(runs: RunFacts[]): Star {
  const star: Star = { approved: 0, clean: 0, wrong: 0, awaitingVerdict: 0, unjudged: 0 };
  for (const r of runs) {
    if (r.afterApproval !== null) star.approved++;
    if (r.rolledBack || r.verdict === 'no') { star.wrong++; continue; }
    if (r.phase !== 'shipped') continue;
    if (r.verdict === null) star.unjudged++;
    if (r.afterApproval !== 0) continue;
    if (r.verdict === 'yes') star.clean++; else star.awaitingVerdict++;
  }
  return star;
}
