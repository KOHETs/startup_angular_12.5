import { Component, computed, inject, signal } from '@angular/core';
import { advanceBy, fmt, ScenarioId, SCENARIOS } from './domain';
import { HistoryView } from './ui/history-view';
import { Panel } from './ui/panel';
import { RefTag } from './ui/ref-tag';
import { phaseSummary } from './ui/phase';
import { UiPrefs } from './ui/prefs';
import { EventStore } from './ui/store';

@Component({
  selector: 'app-root',
  imports: [Panel, HistoryView, RefTag],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly store = inject(EventStore);
  protected readonly prefs = inject(UiPrefs);
  protected readonly fmt = fmt;
  protected readonly scenarios = SCENARIOS;

  protected readonly s = this.store.state;
  protected readonly scenarioId = signal<ScenarioId>('fcfs');
  protected readonly phase = computed(() => phaseSummary(this.s()));
  protected readonly timeline = computed(() => {
    const { now, config: c } = this.s();
    return [
      { label: '募集開始', at: c.openAt },
      { label: '募集締切', at: c.closeAt },
      { label: '受付開始', at: c.checkinAt },
      { label: '当日枠の開放可能', at: c.walkinAt },
    ].map((t) => ({ ...t, passed: t.at <= now }));
  });

  /** デモ時計。途中の期限切れ・次の案内は、実際の発生時刻順に反映される（clock.ts › advanceBy）。 */
  protected advance(minutes: number): void {
    this.store.dispatch((st) => advanceBy(st, { actor: 'S1', minutes }));
  }

  protected reset(id: string): void {
    this.store.reset(id as ScenarioId);
  }

  protected readonly scenarioDescription = computed(() => SCENARIOS.find((x) => x.id === this.scenarioId())?.description ?? '');
}
