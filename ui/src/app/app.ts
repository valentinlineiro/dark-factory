// The page: what waits for you at the left, one sheet at the right.
import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import type { RecordView, Row, Sheet } from '../../../src/application/sheet-types';
import { Api, Unauthorized } from './api';
import { SheetView } from './sheet-view';
import { SHORT } from './words';

const POLL_MS = 5000;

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

  waiting = computed(() => this.rows().filter((r) => r.need && !r.aside));
  working = computed(() => this.rows().filter((r) => r.busy));
  broken = computed(() => this.rows().filter((r) => r.error && !r.aside));
  aside = computed(() => this.rows().filter((r) => r.aside));

  constructor() {
    void this.refresh();
    const timer = setInterval(() => void this.refresh(), POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  async toggleRecord() {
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
      if (!projects.includes(this.project())) this.project.set(projects[0] ?? '');
    } catch { this.problem.set('The factory cannot be reached.'); }
  }

  async begin() {
    const result = await this.api.begin(this.project(), this.goal());
    if (!result.ok) return this.problem.set(result.reason);
    this.goal.set('');
    this.starting.set(false);
    this.started.set(true); // the run shows under Working once it has measured today's tests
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
      if (!row || row.error) this.sheet.set(null);
      else {
        const sheet = await this.api.sheet(row.id);
        if (this.selected() === sheet.id) this.sheet.set(sheet);
      }
      this.state.set('ok');
    } catch (error) {
      this.state.set(error instanceof Unauthorized ? 'unauthorized' : 'unreachable');
    }
  }
}
