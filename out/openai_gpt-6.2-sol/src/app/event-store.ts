import { Injectable, signal } from '@angular/core';
import { execute, type Command, type Result } from './event-operations';
import { createState, type Actor, type Scenario, type State } from './event-state';

const STORAGE_KEY = 'meetup-desk/v1';

@Injectable({ providedIn: 'root' })
export class EventStore {
  private readonly current = signal(this.load() ?? createState());
  readonly state = this.current.asReadonly();

  constructor() {
    void navigator.locks.request(STORAGE_KEY, () => {
      const latest = this.load();
      if (latest) this.current.set(latest);
      else this.persist(this.current());
    });
    window.addEventListener('storage', event => {
      if (event.key === STORAGE_KEY) this.current.set(this.load() ?? createState());
    });
  }

  async run(actor: Actor, command: Command, epoch: string): Promise<Result> {
    return navigator.locks.request(STORAGE_KEY, () => {
      const latest = this.load() ?? this.current();
      if (latest.epoch !== epoch) {
        this.current.set(latest);
        throw new Error('デモデータが切り替わりました。画面の最新状態からやり直してください');
      }
      // Publish one snapshot only after every consequence of the operation succeeds.
      try {
        const draft = structuredClone(latest);
        const result = execute(draft, actor, command);
        this.persist(draft);
        return result;
      } catch (error) {
        this.current.set(latest);
        throw error;
      }
    });
  }

  async reset(scenario: Scenario) {
    await navigator.locks.request(STORAGE_KEY, () => this.persist(createState(scenario)));
  }

  private persist(state: State) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    this.current.set(state);
  }

  private load(): State | undefined {
    const json = localStorage.getItem(STORAGE_KEY);
    if (!json) return undefined;
    try {
      return JSON.parse(json) as State;
    } catch {
      return undefined;
    }
  }
}
