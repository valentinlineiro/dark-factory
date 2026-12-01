// The screenshots a build left behind.
import { Component, effect, inject, input, signal } from '@angular/core';
import type { Sheet } from '../../../src/application/sheet-types';
import { Api } from './api';

@Component({
  selector: 'app-shots',
  template: `
    @for (shot of shown(); track shot.name + shot.viewport) {
      <figure>
        <a [href]="shot.url" target="_blank" rel="noopener" title="Open full size">
          <img [src]="shot.url" [alt]="shot.name + ' on ' + shot.viewport">
        </a>
        <figcaption>{{ shot.name }} · {{ shot.viewport }}</figcaption>
      </figure>
    }`,
})
export class Shots {
  sheet = input.required<Sheet>();
  shown = signal<{ viewport: string; name: string; url: string }[]>([]);
  private api = inject(Api);

  constructor() {
    effect(async () => {
      const { id, version, shots } = this.sheet();
      const found = await Promise.all(shots.map(async (shot) => {
        try { return { ...shot, url: await this.api.shot(id, version, shot.viewport, shot.name) }; } catch { return null; }
      }));
      if (this.sheet().id === id) this.shown.set(found.filter((s) => s !== null));
    });
  }
}
