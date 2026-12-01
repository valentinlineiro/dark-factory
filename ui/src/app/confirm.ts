// A second, deliberate step before anything reaches production.
import { Component, ElementRef, afterNextRender, input, output, viewChild } from '@angular/core';

@Component({
  selector: 'app-confirm',
  template: `
    <dialog #dialog aria-labelledby="confirm-what" (cancel)="no.emit()">
      <p id="confirm-what">{{ what() }}</p>
      <button type="button" class="primary" (click)="yes.emit()">{{ action() }}</button>
      <button type="button" autofocus (click)="no.emit()">Cancel</button>
    </dialog>`,
})
export class Confirm {
  what = input.required<string>();
  action = input.required<string>();
  yes = output();
  no = output();
  private dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      if (dialog.showModal) dialog.showModal();
      else dialog.setAttribute('open', ''); // the test DOM has no modal
    });
  }
}
