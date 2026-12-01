// The command line's options, shared with the page so it can check what it sends.
export const OPTIONS = {
  project: { type: 'string' }, 'add-runs': { type: 'string' }, 'add-hours': { type: 'string' },
  rule: { type: 'string', multiple: true }, redefine: { type: 'boolean' }, run: { type: 'boolean' }, port: { type: 'string' },
} as const;
