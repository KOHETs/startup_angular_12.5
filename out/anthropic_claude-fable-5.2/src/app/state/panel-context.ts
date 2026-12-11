import { Injectable, computed, inject, signal } from '@angular/core';
import { Actor, AppState, CommandBody, Result } from '../domain/model';
import { EventStore } from './event-store';

export interface PanelResult {
  result: Result;
  rev: number;
}

/**
 * State of one operation panel: who is acting, and which version of the event the
 * panel is *showing*. Freezing keeps showing an old snapshot while commands still go
 * to the live store, which reproduces "acting from a stale screen" inside one tab.
 */
@Injectable()
export class PanelContext {
  private readonly store = inject(EventStore);

  readonly actorId = signal('A');
  readonly frozen = signal<AppState | null>(null);
  readonly live = this.store.state;
  readonly view = computed(() => this.frozen() ?? this.store.state());
  readonly behind = computed(() =>
    this.frozen() ? this.store.state().rev - this.frozen()!.rev : 0,
  );
  readonly isStaff = computed(() => this.view().staff.some((p) => p.id === this.actorId()));
  readonly actor = computed<Actor>(() => ({
    kind: this.isStaff() ? 'staff' : 'participant',
    id: this.actorId(),
  }));
  readonly last = signal<PanelResult | null>(null);

  run(body: CommandBody): Result {
    const result = this.store.dispatch(this.actor(), body);
    // Marking a notification read is not worth replacing the last visible outcome.
    if (body.type !== 'markRead') this.last.set({ result, rev: this.store.state().rev });
    return result;
  }

  toggleFreeze(): void {
    this.frozen.set(this.frozen() ? null : this.store.state());
  }
}
