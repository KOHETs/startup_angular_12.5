import { Component, computed, input, signal } from '@angular/core';
import { actorLabel, EventState, fmt } from '../domain';

/** 操作履歴: 誰がいつ何をしたか、その操作でどの枠・案内が変わったか（因果順）と、実装箇所。 */
@Component({
  selector: 'app-history',
  template: `
    <div class="row">
      <label><input type="checkbox" [checked]="withSystem()" (change)="withSystem.set(!withSystem())" /> システム（期限切れ・時刻イベント）を含める</label>
      <span class="muted">{{ records().length }} 件</span>
    </div>
    <ol class="history">
      @for (h of records(); track h.id) {
        <li>
          <div class="h-head">
            <span class="time">{{ fmt(h.at) }}</span>
            <span class="actor" [class.sys]="h.actor === 'SYS'">{{ actorLabel(h.actor) }}</span>
            <strong>{{ h.action }}</strong>
            <code class="ref" [title]="'src/app/domain/' + h.code">{{ h.code }}</code>
            <span class="muted">rev {{ h.rev }}</span>
          </div>
          @if (h.steps.length) {
            <div class="chain">
              @for (st of h.steps; track $index) {
                <span class="step">{{ st }}</span>
                @if (!$last) { <span class="arrow">→</span> }
              }
            </div>
          }
        </li>
      }
    </ol>
  `,
})
export class HistoryView {
  readonly state = input.required<EventState>();
  protected readonly withSystem = signal(true);
  protected readonly fmt = fmt;
  protected readonly actorLabel = actorLabel;
  protected readonly records = computed(() =>
    this.state()
      .history.filter((h) => this.withSystem() || h.actor !== 'SYS')
      .slice()
      .reverse(),
  );
}
