import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { hhmm } from '../domain';
import { PanelContext } from '../state/panel-context';

@Component({
  selector: 'app-staff-history',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section>
      <h3>操作履歴 <code class="src">core.ts › execute / Tx.effect</code></h3>
      <p class="small muted">1つの操作で起きた連鎖（枠の解放 → 次の人への案内 → 通知）を、その操作の下にまとめて記録しています。</p>
      <input [value]="filter()" (input)="filter.set($any($event.target).value)" placeholder="絞り込み（例: C 上田）" />
      @for (l of rows(); track l.id) {
        <div class="log">
          <div><span class="time">{{ hhmm(l.at) }}</span> <strong>{{ l.actor }}</strong> — {{ l.action }}
            @if (l.reason) { <span class="tag">理由: {{ l.reason }}</span> }
          </div>
          <ul class="small">
            @for (e of l.effects; track $index) {
              <li><span class="time">{{ hhmm(e.at) }}</span> → {{ e.text }}</li>
            }
          </ul>
        </div>
      }
    </section>
  `,
})
export class StaffHistory {
  protected readonly ctx = inject(PanelContext);
  protected readonly hhmm = hhmm;
  protected readonly filter = signal('');
  protected readonly rows = computed(() => {
    const q = this.filter().trim();
    const log = this.ctx.state().log.slice().reverse();
    if (!q) return log;
    return log.filter((l) => [l.actor, l.action, l.reason ?? '', ...l.effects.map((e) => e.text)].some((t) => t.includes(q)));
  });
}
