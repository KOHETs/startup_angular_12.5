import { Component, inject, input } from '@angular/core';
import { ActionVm } from '../domain/views';
import { PanelContext } from '../state/panel-context';
import { CodeRef } from './code-ref';

/** Renders domain-provided actions; a disabled button always says why. */
@Component({
  selector: 'app-actions',
  imports: [CodeRef],
  template: `
    @for (a of actions(); track a.label) {
      <div class="action">
        <button
          type="button"
          class="btn"
          [class]="a.tone"
          [disabled]="!!a.block"
          (click)="ctx.run(a.body)"
        >
          {{ a.label }}
        </button>
        @if (a.block) {
          <span class="why">今はできません: {{ a.block }}</span>
        }
        <app-code [fn]="a.fn" />
      </div>
    }
  `,
})
export class ActionList {
  readonly actions = input.required<ActionVm[]>();
  protected readonly ctx = inject(PanelContext);
}
