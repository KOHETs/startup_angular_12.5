import { Injectable, signal } from '@angular/core';
import { createState, EventState, Result, ScenarioId } from '../domain';

const KEY = 'tech-meetup:state:v1';

/**
 * 状態の唯一の置き場。localStorage に保存して再読み込みで復元する。
 * dispatch は毎回「保存済みの最新状態」を読み直してから適用するので、
 * 別タブや古い画面が持っている状態に対して操作しても、最新状態の上で検証される。
 */
@Injectable({ providedIn: 'root' })
export class EventStore {
  readonly state = signal<EventState>(this.load());

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === KEY) this.state.set(this.load());
      });
    }
  }

  private load(): EventState {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as EventState;
        if (parsed?.version === 1) return parsed;
      }
    } catch {
      /* 壊れた保存データは捨てて初期状態に戻す */
    }
    return createState('fcfs');
  }

  private save(s: EventState): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* 保存できなくても画面は動かす */
    }
  }

  /** 検証に失敗した操作は一切反映しない（複製に適用し、成功時のみ採用）。 */
  dispatch<T>(fn: (s: EventState) => Result<T>): Result<T> {
    const latest = this.load();
    const draft = structuredClone(latest);
    const result = fn(draft);
    if (result.ok) {
      this.save(draft);
      this.state.set(draft);
    } else if (latest.rev !== this.state().rev) {
      this.state.set(latest);
    }
    return result;
  }

  reset(id: ScenarioId): void {
    const s = createState(id);
    this.save(s);
    this.state.set(s);
  }
}
