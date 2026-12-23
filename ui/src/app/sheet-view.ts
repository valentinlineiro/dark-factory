import { DatePipe } from '@angular/common';
// The batch record: the change in the main column, what was and was not checked beside the signature, sign-off below it.
import { Component, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import type { Sheet } from '../../../src/application/sheet-types';
import { Api } from './api';
import { Confirm } from './confirm';
import { MarkdownView } from './markdown-view';
import { Shots } from './shots';
import { STATUS, STOPS, attackSummary, heading, readAge, tally } from './words';

type Asking = { action: 'ship' | 'rollback' | 'resume' | 'stop'; yes: string; what: string; version: string };

@Component({
  selector: 'app-sheet',
  imports: [Confirm, MarkdownView, Shots, DatePipe],
  templateUrl: './sheet-view.html',
})
export class SheetView {
  sheet = input.required<Sheet>();
  protected readAge = readAge;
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
  // The version on screen when the user started writing: their words are about that one.
  private seen = linkedSignal({ source: this.id, computation: () => null as string | null });

  heading = computed(() => heading(this.sheet()));
  tally = computed(() => tally(this.sheet()));
  STATUS = STATUS;
  off = computed(() => this.sending() || this.stale());
  unsure = computed(() => this.sheet().criteria.filter((c) => c.status === 'unsure'));
  attack = computed(() => attackSummary(this.sheet()));
  STOPS = STOPS;
  below = computed(() => {
    const { unchecked, concerns } = this.attack();
    const parts = [...(unchecked.length ? [`${unchecked.length} not checked`] : []),
      ...(concerns.length ? [`${concerns.length} concern${concerns.length === 1 ? '' : 's'}`] : [])];
    return `Below: ${parts.join(', ')}.`;
  });

  constructor() {
    // A confirmation describes one version of the run: if the run moves on, it is withdrawn. A stop is
    // about the run, not a version of it, and a working run moves on all the time.
    effect(() => {
      const { version, stoppable } = this.sheet(), asking = untracked(this.asking);
      if (!asking || (asking.action === 'stop' ? stoppable : asking.version === version)) return;
      this.asking.set(null);
      this.refused.set('The run changed while you were deciding: look again.');
    });
  }

  type(event: Event) {
    this.seen.update((seen) => seen ?? this.sheet().version);
    this.text.set(this.value(event));
  }

  value = (event: Event) => (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  checked = (event: Event) => (event.target as HTMLInputElement).checked;
  rule = (id: number, status: string) => this.rulings.update((r) => ({ ...r, [id]: status }));

  confirm(action: Asking['action']) {
    const s = this.sheet(), branch = s.branch ?? 'the deploy branch', commit = s.commit?.slice(0, 12) ?? 'unknown';
    const said = {
      ship: ['Yes, ship', `Ship ${s.project}: push commit ${commit} to ${branch}, which deploys it.`],
      rollback: ['Yes, roll back', `Roll back ${s.project}: undo commit ${s.pushed?.slice(0, 12)} on ${branch}, which deploys the old code.`],
      resume: ['Yes, resume shipping', `Resume shipping ${s.project}: this goes on pushing commit ${commit} to ${branch}, which deploys it.`],
      stop: ['Yes, stop', `Stop this run of ${s.project} for good: it cannot be resumed.`],
    }[action];
    this.refused.set('');
    this.asking.set({ action, yes: said[0]!, what: said[1]!, version: s.version });
  }

  /** Sends words: an answer, or what is wrong. */
  say() {
    const body: Record<string, unknown> = { text: this.text() };
    const stop = this.sheet().stopKind;
    if (stop === 'unsure' && Object.keys(this.rulings()).length) body['rulings'] = this.rulings();
    if (stop === 'limit' && this.addRuns()) body['addRuns'] = Number(this.addRuns());
    if (stop === 'limit' && this.addHours()) body['addHours'] = Number(this.addHours());
    if (this.redefine()) body['redefine'] = true;
    return this.act('answer', body, this.seen() ?? undefined);
  }

  async act(action: string, extra: object = {}, about?: string) {
    if (this.off()) return;
    const { id, version: current } = this.sheet();
    const version = about ?? current;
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
      this.seen.set(null); // a refusal tells them to look again; the next try is about what they then see
      this.sending.set(false);
      this.acted.emit();
    }
  }
}
