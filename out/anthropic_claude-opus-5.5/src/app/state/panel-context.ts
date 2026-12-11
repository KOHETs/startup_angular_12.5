import { Injectable, computed, inject, signal } from '@angular/core';
import { CommandResult, EventState } from '../domain';
import { EventStore, Outcome } from './event-store';

/** One per operation panel: who is acting there and what the last operation returned. */
@Injectable()
export class PanelContext {
  private readonly store = inject(EventStore);
  readonly actorId = signal('A');
  readonly result = signal<CommandResult | null>(null);
  readonly state = this.store.state;
  readonly actor = computed(() => this.state().people.find((p) => p.id === this.actorId()));

  run<T>(command: (latest: EventState, actorId: string) => Outcome<T>): CommandResult<T> {
    const r = this.store.exec((latest) => command(latest, this.actorId()));
    this.result.set(r);
    return r;
  }

  update(fn: (latest: EventState, actorId: string) => EventState): void {
    this.store.update((latest) => fn(latest, this.actorId()));
  }
}
