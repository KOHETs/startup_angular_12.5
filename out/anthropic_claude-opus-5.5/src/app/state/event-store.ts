import { Injectable, signal } from '@angular/core';
import { CommandResult, EventState, ScenarioId, createScenario } from '../domain';

export const STORAGE_KEY = 'study-event-demo/v1';

export type Outcome<T = unknown> = { state: EventState; result: CommandResult<T> };

/**
 * Single source of truth for every panel and every tab. Commands are pure functions in
 * src/app/domain; this store only decides which state they run against and persists the result.
 */
@Injectable({ providedIn: 'root' })
export class EventStore {
  readonly state = signal<EventState>(this.read() ?? createScenario('standard'));

  constructor() {
    if (typeof window === 'undefined') return;
    // Another tab wrote: adopt it so this tab's lists refresh. Previews held by components keep
    // their old snapshot on purpose — that is what the stale-operation checks compare against.
    window.addEventListener('storage', (ev) => {
      if (ev.key !== STORAGE_KEY) return;
      const next = this.read();
      if (next) this.state.set(next);
    });
    this.write(this.state());
  }

  /**
   * Runs a command against the newest persisted state, not the signal value this tab last saw:
   * a write from another tab may not have reached the storage listener yet.
   */
  exec<T>(command: (latest: EventState) => Outcome<T>): CommandResult<T> {
    const latest = this.read() ?? this.state();
    const { state, result } = command(latest);
    if (result.ok) this.commit(state);
    else if (latest !== this.state()) this.state.set(latest);
    return result;
  }

  /** For non-logged UI state (notice read flags). */
  update(fn: (latest: EventState) => EventState): void {
    const latest = this.read() ?? this.state();
    const next = fn(latest);
    if (next !== latest) this.commit(next);
  }

  reset(id: ScenarioId): void {
    this.commit(createScenario(id));
  }

  private commit(next: EventState): void {
    this.state.set(next);
    this.write(next);
  }

  private read(): EventState | undefined {
    try {
      const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as EventState) : undefined;
    } catch {
      return undefined;
    }
  }

  private write(s: EventState): void {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(s));
  }
}
