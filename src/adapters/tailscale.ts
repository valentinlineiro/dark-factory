// This machine's address on the user's tailnet, from `tailscale status --json`.
import { execFileSync } from 'node:child_process';

export interface Tailnet { ip: string; /** What the page may be reached by: the address and, when there is one, the MagicDNS name. */ names: string[] }

export function tailnet(statusJson: string): Tailnet {
  const status = JSON.parse(statusJson);
  if (status.BackendState !== 'Running') throw new Error(`tailscale is not connected (${status.BackendState ?? 'no state'}): run "tailscale up"`);
  const ip = (status.Self?.TailscaleIPs ?? []).find((a: string) => /^100\.\d+\.\d+\.\d+$/.test(a));
  if (!ip) throw new Error('this machine has no Tailscale IPv4 address');
  const name = String(status.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase();
  return { ip, names: [ip, ...(name ? [name] : [])] };
}

export const readTailnet = (): Tailnet => {
  try { return tailnet(execFileSync('tailscale', ['status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('tailscale is not installed here');
    throw error;
  }
};
