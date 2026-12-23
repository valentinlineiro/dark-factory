// The page: what waits for you at the left, one sheet at the right.
import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import type { MachineView, QuotaView, RecordView, Row, Sheet } from '../../../src/application/sheet-types';
import { Api, Unauthorized } from './api';
import { SheetView } from './sheet-view';
import { SHORT } from './words';

const POLL_MS = 5000;
const START_POLL_MS = 1000;
const START_POLLS = 30;

@Component({
  selector: 'app-root',
  imports: [DatePipe, SheetView],
  templateUrl: './app.html',
})
export class App {
  private api = inject(Api);
  rows = signal<Row[]>([]);
  sheet = signal<Sheet | null>(null);
  selected = signal<string | null>(null);
  state = signal<'loading' | 'ok' | 'unreachable' | 'unauthorized'>('loading');
  showAside = signal(false);
  SHORT = SHORT;
  // A new run: the form, what is typed, and how the last start went.
  projects = signal<string[]>([]);
  starting = signal(false);
  project = signal('');
  goal = signal('');
  problem = signal('');
  started = signal(false);
  record = signal<RecordView | null>(null);
  showRecord = signal(false);
  machine = signal<MachineView | null>(null);
  showMachine = signal(false);

  /** What on this machine needs the owner, in a word for the header; empty when nothing does. */
  attention = computed(() => {
    const m = this.machine();
    if (!m) return '';
    const h = m.health;
    return h.image || h.blocked ? 'broken' : m.latest && m.version && m.latest !== m.version ? 'update available' : h.problems.length || h.warnings.length ? 'needs a look' : '';
  });
  quota = signal<QuotaView>({ reserve: null, tools: [] });

  /** Per tool, the week with least left: what runs out first. Tools whose limits are all off or unread show nothing. */
  quotas = computed(() => this.quota().tools.flatMap((t) => {
    const weeks = t.windows.filter((w) => w.window === 'weekly' && w.left !== null);
    if (!weeks.length) return [];
    const w = weeks.reduce((a, b) => (b.left! < a.left! ? b : a));
    const reserve = this.quota().reserve;
    // Nothing refreshes a reading by itself: after an hour it says how old it is, so it is not taken for today's.
    const hours = Math.floor((Date.now() - Date.parse(t.at)) / 3_600_000);
    const fives = t.windows.filter((x) => x.window === 'five-hour' && x.left !== null);
    const five = fives.length ? fives.reduce((a, b) => (b.left! < a.left! ? b : a)) : null;
    return [{ tool: t.tool, left: w.left!, scope: w.scope, resets: w.resets, at: t.at, five: five?.left ?? null, fiveResets: five?.resets ?? null, low: reserve !== null && w.left! < reserve, age: hours >= 1 ? `read ${hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} h`} ago` : '' }];
  }));

  selectedRow = computed(() => this.rows().find((r) => r.id === this.selected()));
  waiting = computed(() => this.rows().filter((r) => r.need && !r.aside));
  working = computed(() => this.rows().filter((r) => r.busy));
  broken = computed(() => this.rows().filter((r) => r.error && !r.aside));
  aside = computed(() => this.rows().filter((r) => r.aside));

  constructor() {
    void this.refresh();
    const timer = setInterval(() => void this.refresh(), POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  toggleMachine() {
    this.showMachine.set(!this.showMachine());
    this.showRecord.set(false);
  }

  async toggleRecord() {
    this.showMachine.set(false);
    this.showRecord.set(!this.showRecord());
    if (this.showRecord()) try { this.record.set(await this.api.record()); } catch { this.record.set(null); }
  }

  async openForm() {
    this.started.set(false);
    this.problem.set('');
    this.starting.set(true);
    try {
      const projects = await this.api.projects();
      this.projects.set(projects);
      // No project is chosen for you, except the one you used last.
      const last = localStorage.getItem('factory-project') ?? '';
      this.project.set(projects.includes(last) ? last : '');
    } catch { this.problem.set('The factory cannot be reached.'); }
  }

  async begin() {
    const known = new Set(this.rows().map((r) => r.id));
    const result = await this.api.begin(this.project(), this.goal());
    if (!result.ok) return this.problem.set(result.reason);
    localStorage.setItem('factory-project', this.project());
    this.goal.set('');
    this.starting.set(false);
    this.started.set(true);
    // The run's folder appears within seconds: open it as soon as it does.
    for (let i = 0; i < START_POLLS; i++) {
      await new Promise((resolve) => setTimeout(resolve, START_POLL_MS));
      await this.refresh();
      const fresh = this.rows().find((r) => !known.has(r.id));
      if (fresh) return void (this.started.set(false), await this.open(fresh.id));
    }
  }

  async open(id: string) {
    this.selected.set(id);
    await this.refresh();
    document.querySelector('main')?.scrollIntoView?.({ block: 'start' });
  }

  async refresh(): Promise<void> {
    try {
      const rows = await this.api.rows();
      this.rows.set(rows);
      // The oldest waiting run opens by itself; a chosen one stays, also once it is being worked on.
      const id = rows.some((r) => r.id === this.selected()) ? this.selected() : (this.waiting()[0]?.id ?? null);
      this.selected.set(id);
      const row = rows.find((r) => r.id === id);
      // A run still measuring today's tests has no state yet, so no sheet: that is not the factory being gone.
      if (!row || row.error || !row.project) this.sheet.set(null);
      else {
        const sheet = await this.api.sheet(row.id);
        if (this.selected() === sheet.id) this.sheet.set(sheet);
      }
      this.state.set('ok');
      // The header's tally. A record that cannot be read leaves the last one: it is not the factory being gone.
      try { this.record.set(await this.api.record()); } catch { /* keep the last */ }
      try { this.quota.set(await this.api.quota()); } catch { /* keep the last */ }
      try { this.machine.set(await this.api.machine()); } catch { /* keep the last; an older factory has no machine view */ }
    } catch (error) {
      this.state.set(error instanceof Unauthorized ? 'unauthorized' : 'unreachable');
    }
  }
}
