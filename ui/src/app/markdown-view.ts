// A model's markdown as a document. See markdown.ts for why no HTML is built.
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { parse } from './markdown';

@Component({
  selector: 'app-markdown',
  imports: [NgTemplateOutlet],
  template: `
    @for (b of blocks(); track $index) {
      @switch (b.kind) {
        @case ('heading') { <p [class]="'md-h md-h' + b.level"><ng-container [ngTemplateOutlet]="parts" [ngTemplateOutletContext]="{ $implicit: b.inline }" /></p> }
        @case ('list') {
          @if (b.ordered) { <ol>@for (item of b.items; track $index) { <li><ng-container [ngTemplateOutlet]="parts" [ngTemplateOutletContext]="{ $implicit: item }" /></li> }</ol> }
          @else { <ul>@for (item of b.items; track $index) { <li><ng-container [ngTemplateOutlet]="parts" [ngTemplateOutletContext]="{ $implicit: item }" /></li> }</ul> }
        }
        @case ('code') { <pre class="md-code">{{ b.text }}</pre> }
        @default { <p><ng-container [ngTemplateOutlet]="parts" [ngTemplateOutletContext]="{ $implicit: b.inline }" /></p> }
      }
    }
    <ng-template #parts let-items>
      @for (p of items; track $index) {
        @switch (p.kind) { @case ('code') {<code>{{ p.text }}</code>} @case ('strong') {<strong>{{ p.text }}</strong>} @default {<ng-container>{{ p.text }}</ng-container>} }
      }
    </ng-template>`,
})
export class MarkdownView {
  text = input.required<string>();
  protected blocks = computed(() => parse(this.text()));
}
