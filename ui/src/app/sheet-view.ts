// The proof sheet: the change in the main column, what was and was not checked in the margin, sign-off below it.
import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import type { Sheet } from '../../../src/application/sheet-types';
import { Api } from './api';
import { Confirm } from './confirm';
import { Shots } from './shots';
import { STATUS, heading, tally } from './words';

type Asking = { action: 'ship' | 'rollback'; yes: string; what: string };

@Component({
  selector: 'app-sheet',
  imports: [Confirm, Shots],
  templateUrl: './sheet-view.html',
})
export class SheetView {
  sheet = input.required<Sheet>();
  /** The factory cannot be reached: nothing may be sent from an old sheet. */
  stale = input(false);
  acted = output();

  private api = inject(Api);
  private id = computed(() => this.sheet().id);
  // What the user typed belongs to one run, and survives the refreshes of it.
  text = linkedSignal({ source: this.id, computation: () => '' });
  writing = linkedSignal({ source: this.id, computation: () => false });
  rulings = linkedSignal({ source: this.id, computation: () => ({}) as Record<number, string> });
  addRuns = linkedSignal({ source: this.id, computation: () => '' });
  addHours = linkedSignal({ source: this.id, computation: () => '' });
  redefine = linkedSignal({ source: this.id, computation: () => false });
  asking = linkedSignal({ source: this.id, computation: () => null as Asking | null });
  refused = linkedSignal({ source: this.id, computation: () => '' });
  sent = linkedSignal({ source: this.id, computation: () => '' });
  unfolded = linkedSignal({ source: this.id, computation: () => false });
  sending = signal(false);

  heading = computed(() => heading(this.sheet()));
  tally = computed(() => tally(this.sheet()));
  STATUS = STATUS;
  off = computed(() => this.sending() || this.stale());
  unsure = computed(() => this.sheet().criteria.filter((c) => c.status === 'unsure'));
  confidence = computed(() => {
    const { confidence, threshold } = this.sheet();
    return confidence === null ? 'No confidence score.' : `Confidence ${confidence}; it ships alone from ${threshold}.`;
  });

  value = (event: Event) => (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  checked = (event: Event) => (event.target as HTMLInputElement).checked;
  rule = (id: number, status: string) => this.rulings.update((r) => ({ ...r, [id]: status }));

  confirm(action: 'ship' | 'rollback') {
    const s = this.sheet(), branch = s.branch ?? 'the deploy branch';
    this.asking.set(action === 'ship'
      ? { action, yes: 'Yes, ship', what: `Ship ${s.project}: push commit ${s.commit?.slice(0, 12) ?? 'unknown'} to ${branch}, which deploys it.` }
      : { action, yes: 'Yes, roll back', what: `Roll back ${s.project}: undo commit ${s.pushed?.slice(0, 12)} on ${branch}, which deploys the old code.` });
  }

  /** Sends words: an answer, or what is wrong. */
  say() {
    const body: Record<string, unknown> = { text: this.text() };
    const stop = this.sheet().stopKind;
    if (stop === 'unsure' && Object.keys(this.rulings()).length) body['rulings'] = this.rulings();
    if (stop === 'limit' && this.addRuns()) body['addRuns'] = Number(this.addRuns());
    if (stop === 'limit' && this.addHours()) body['addHours'] = Number(this.addHours());
    if (this.redefine()) body['redefine'] = true;
    return this.act('answer', body);
  }

  async act(action: string, extra: object = {}) {
    if (this.off()) return;
    const { id, version } = this.sheet();
    this.asking.set(null);
    this.sending.set(true);
    this.refused.set('');
    this.sent.set('');
    try {
      const result = await this.api.act(id, action, { version, ...extra });
      if (result.ok) {
        this.sent.set(action === 'aside' ? '' : 'Started.');
        this.text.set('');
        this.writing.set(false);
      } else this.refused.set(result.reason);
    } catch {
      this.refused.set('The factory cannot be reached. Nothing may have started: look again before retrying.');
    } finally {
      this.sending.set(false);
      this.acted.emit();
    }
  }
}
