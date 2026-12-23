// The factory's server. The key arrives once in the link and stays in this tab only.
import { Injectable } from '@angular/core';
import type { MachineView, QuotaView, RecordView, Row, Sheet } from '../../../src/application/sheet-types';

export class Unauthorized extends Error {}

@Injectable({ providedIn: 'root' })
export class Api {
  private shots = new Map<string, string>();

  constructor() {
    const given = new URLSearchParams(location.hash.slice(1)).get('k');
    if (!given) return;
    sessionStorage.setItem('factory-key', given);
    history.replaceState(null, '', location.pathname);
  }

  private async get(url: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(url, { ...init, headers: { 'x-factory-token': sessionStorage.getItem('factory-key') ?? '' } });
    if (response.status === 401) throw new Unauthorized();
    return response;
  }

  private async read<T>(url: string): Promise<T> {
    const response = await this.get(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
  }

  rows = () => this.read<Row[]>('/api/runs');
  sheet = (id: string) => this.read<Sheet>(`/api/runs/${encodeURIComponent(id)}`);

  /** A screenshot as an address the page can show: an <img> alone could not send the key. */
  async shot(id: string, version: string, viewport: string, name: string): Promise<string> {
    const at = [id, version, viewport, name].join('/');
    if (!this.shots.has(at)) {
      const response = await this.get(`/api/runs/${encodeURIComponent(id)}/shots/${viewport}/${encodeURIComponent(name)}`);
      if (!response.ok) throw new Error('no screenshot');
      this.shots.set(at, URL.createObjectURL(await response.blob()));
    }
    return this.shots.get(at)!;
  }

  quota = () => this.read<QuotaView>('/api/quota');
  record = () => this.read<RecordView>('/api/record');
  machine = () => this.read<MachineView>('/api/machine');
  projects = () => this.read<string[]>('/api/projects');

  async begin(project: string, goal: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const response = await this.get('/api/new', { method: 'POST', body: JSON.stringify({ project, goal }) });
    if (response.ok) return { ok: true };
    return { ok: false, reason: (await response.json().catch(() => null))?.reason ?? `the factory answered ${response.status}` };
  }

  async act(id: string, action: string, body: object): Promise<{ ok: true } | { ok: false; reason: string }> {
    const response = await this.get(`/api/runs/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: JSON.stringify(body) });
    if (response.ok) return { ok: true };
    const reason = (await response.json().catch(() => null))?.reason;
    return { ok: false, reason: reason ?? `the factory answered ${response.status}` };
  }
}
