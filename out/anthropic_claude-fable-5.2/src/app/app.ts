import { Component, computed, inject, signal } from '@angular/core';
import { hhmm } from './domain/labels';
import { ScenarioId } from './domain/model';
import { SCENARIOS } from './domain/scenarios';
import { phases } from './domain/views';
import { EventStore } from './state/event-store';
import { CodeRef } from './ui/code-ref';
import { OperationPanel } from './ui/operation-panel';

@Component({
  selector: 'app-root',
  imports: [OperationPanel, CodeRef],
  templateUrl: './app.html',
  host: { '[class.hide-code]': '!showCode()' },
})
export class App {
  private readonly store = inject(EventStore);

  protected readonly s = this.store.state;
  protected readonly now = computed(() => hhmm(this.s().now));
  protected readonly phases = computed(() => phases(this.s()));
  protected readonly scenarios = SCENARIOS;
  protected readonly scenario = signal<ScenarioId>(this.s().scenario);
  protected readonly showCode = signal(true);
  protected readonly lastAdvance = signal('');
  /** Changes on reset so the panels are rebuilt and drop previews of the old data. */
  protected readonly generation = signal(0);

  protected advance(minutes: number): void {
    const before = this.s().history.length;
    this.store.dispatch({ kind: 'system' }, { type: 'advanceTime', minutes });
    const fired = this.s().history.slice(before, -1);
    this.lastAdvance.set(
      fired.length
        ? `途中で発生: ${fired.map((op) => `${hhmm(op.at)} ${op.title}`).join(' → ')}`
        : '途中で発生した期限切れ・締切はありません',
    );
  }

  protected reset(): void {
    this.store.reset(this.scenario());
    this.generation.update((n) => n + 1);
    this.lastAdvance.set('');
  }

  protected pickScenario(id: string): void {
    this.scenario.set(id as ScenarioId);
  }
}
