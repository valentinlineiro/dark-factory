// The command line's options, shared with the page so it can check what it sends.
export const OPTIONS = {
  project: { type: 'string' }, 'add-runs': { type: 'string' }, 'add-hours': { type: 'string' },
  rule: { type: 'string', multiple: true }, redefine: { type: 'boolean' }, run: { type: 'boolean' }, port: { type: 'string' }, days: { type: 'string' }, 'dry-run': { type: 'boolean' },
  branch: { type: 'string' }, workflow: { type: 'string' }, forge: { type: 'string' }, login: { type: 'boolean' }, rebuild: { type: 'boolean' }, probe: { type: 'boolean' }, tailscale: { type: 'boolean' }, 'keep-key': { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
} as const;
