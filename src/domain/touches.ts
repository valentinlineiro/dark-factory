// How often a run needed its user, worked out from its log.

const USER_EVENTS = new Set(['approved', 'answered', 'fixApproved', 'forceShip', 'stop']);

export function touches(entries: any[], handShipped: boolean): { total: number; afterApproval: number | null } {
  let total = 0, atApproval: number | null = null;
  let sendBacks = 0, rollbacks = 0; // announced in the log before the event they explain
  for (const entry of entries) {
    const event = entry.kind === 'event' ? entry.event : null;
    if (entry.kind === 'rehearsal' && entry.sentBack) sendBacks++;
    else if (entry.kind === 'manual') total++;
    else if (entry.kind === 'rollback-asked') { rollbacks++; total++; }
    else if (!event) continue;
    else if (USER_EVENTS.has(event.type)) total++;
    // The factory's own send-back carries the user's earlier words too, so the note cannot tell them apart.
    else if (event.type === 'redefine') { if (sendBacks) sendBacks--; else total++; }
    else if (event.type === 'suspect') { if (!event.results) total++; }
    else if (event.type === 'rolledBack' && String(event.reason).includes('because you asked')) {
      if (rollbacks) rollbacks--; else total++; // logs from before the request was written down
    }
    if (event?.type === 'approved') atApproval ??= total;
  }
  if (handShipped) total++;
  return { total, afterApproval: atApproval === null ? null : total - atApproval };
}
