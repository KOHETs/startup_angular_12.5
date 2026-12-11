import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommandResult, SCENARIOS, ScenarioId, advanceTime, hhmm, phaseSummary } from './domain';
import { EventStore } from './state/event-store';
import { OperationPanel } from './ui/operation-panel';
import { ResultBox } from './ui/result-box';

@Component({
  selector: 'app-root',
  imports: [OperationPanel, ResultBox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = store.state();
    <header>
      <div class="title">
        <h1>{{ s.eventTitle }}</h1>
        <div class="small muted">{{ s.venue }}・募集 {{ hhmm(s.schedule.recruitStart) }}〜{{ hhmm(s.schedule.recruitEnd) }}・受付開始 {{ hhmm(s.schedule.checkinStart) }}・当日枠開放 {{ hhmm(s.schedule.releaseAt) }}</div>
      </div>
      <div class="clock">
        <span class="now">デモ時刻 {{ hhmm(s.now) }}</span>
        <button (click)="advance(1)">+1分</button>
        <button (click)="advance(10)">+10分</button>
        <button (click)="advance(30)">+30分</button>
        <code class="src">time.ts › advanceTime</code>
      </div>
      <div class="scenario">
        <select #sc>
          @for (o of scenarios; track o.id) { <option [value]="o.id" [selected]="o.id === s.scenario">{{ o.label }}</option> }
        </select>
        <button class="secondary" (click)="reset($any(sc.value))">デモデータを初期状態に戻す</button>
        <label><input type="checkbox" [checked]="twoPanels()" (change)="twoPanels.set(!twoPanels())" /> 2パネル表示</label>
      </div>
    </header>

    <div class="phase">
      <strong>{{ phase().phase }}</strong>
      @for (i of phase().items; track i.label) {
        <span class="tag" [class.ok]="i.open">{{ i.open ? '✓' : '×' }} {{ i.label }}<span class="muted">（{{ i.why }}）</span></span>
      }
      <code class="src">phase.ts › phaseSummary</code>
    </div>
    <app-result-box [result]="clockResult()" />

    <main [class.two]="twoPanels()">
      <app-operation-panel title="パネル1" initialActor="A" />
      @if (twoPanels()) {
        <app-operation-panel title="パネル2" initialActor="S1" />
      }
    </main>
  `,
})
export class App {
  protected readonly store = inject(EventStore);
  protected readonly hhmm = hhmm;
  protected readonly scenarios = SCENARIOS;
  protected readonly twoPanels = signal(true);
  protected readonly clockResult = signal<CommandResult | null>(null);
  protected readonly phase = computed(() => phaseSummary(this.store.state()));

  protected advance(minutes: number): void {
    this.clockResult.set(this.store.exec((s) => advanceTime(s, 'デモ時計', minutes)));
  }

  protected reset(id: ScenarioId): void {
    this.store.reset(id);
    this.clockResult.set(null);
  }
}
