import { Component, computed, inject, signal } from '@angular/core';
import { hhmm } from '../domain/labels';
import { actorLabel } from '../domain/model';
import { PanelContext } from '../state/panel-context';
import { CodeRef } from './code-ref';

@Component({
  selector: 'app-staff-history',
  imports: [CodeRef],
  template: `
    <section class="card" data-testid="history">
      <h3>操作履歴(新しい順)</h3>
      <label class="check">
        <input
          type="checkbox"
          [checked]="onlyChanges()"
          (change)="onlyChanges.set(!onlyChanges())"
        />
        拒否された操作を隠す
      </label>
      <ol class="history">
        @for (op of ops(); track op.id) {
          <li [class.rejected]="op.outcome === 'rejected'">
            <div class="note-head">
              <span class="mono">{{ op.time }}</span>
              <span class="chip">{{ op.who }}</span>
              <strong>{{ op.title }}</strong>
              @if (op.outcome === 'rejected') {
                <span class="chip danger">拒否</span>
              }
            </div>
            <p>{{ op.message }}</p>
            @if (op.effects.length) {
              <ol class="chain">
                @for (e of op.effects; track $index) {
                  <li>{{ e.text }}</li>
                }
              </ol>
            }
            <app-code [fn]="op.command" />
          </li>
        }
      </ol>
    </section>
  `,
})
export class StaffHistory {
  private readonly ctx = inject(PanelContext);
  protected readonly onlyChanges = signal(false);
  protected readonly ops = computed(() => {
    const s = this.ctx.view();
    return s.history
      .filter((op) => !this.onlyChanges() || op.outcome === 'ok')
      .map((op) => ({ ...op, time: hhmm(op.at), who: actorLabel(s, op.actor) }))
      .reverse();
  });
}
