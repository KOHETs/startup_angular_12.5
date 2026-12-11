import { Injectable, signal } from '@angular/core';
import { command, execute } from '../domain/engine';
import { Actor, AppState, CommandBody, Result, ScenarioId } from '../domain/model';
import { createScenario } from '../domain/scenarios';

export const STORAGE_KEY = 'meetup-desk/state/v1';

/**
 * Holds the one shared state, persisted in localStorage so that a reload restores it
 * and a second tab works on the same event.
 */
@Injectable({ providedIn: 'root' })
export class EventStore {
  readonly state = signal<AppState>(this.read() ?? this.write(createScenario('standard')));

  constructor() {
    // Fired only in *other* tabs, which is exactly who needs to hear about a write.
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY) return;
      const latest = this.read();
      if (latest) this.state.set(latest);
    });
  }

  /**
   * Runs a command against the stored state, not against this tab's signal: the
   * `storage` event is asynchronous, so the signal may lag behind a write another tab
   * just made. Reading here is what makes "confirm against the latest state" true
   * across tabs as well as across panels.
   */
  dispatch(actor: Actor, body: CommandBody): Result {
    const { state, result } = execute(this.read() ?? this.state(), command(actor, body));
    this.state.set(this.write(state));
    return result;
  }

  reset(scenario: ScenarioId): void {
    this.state.set(this.write(createScenario(scenario)));
  }

  private read(): AppState | null {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
      return parsed && parsed.version === 1 ? (parsed as AppState) : null;
    } catch {
      return null;
    }
  }

  private write(state: AppState): AppState {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return state;
  }
}
