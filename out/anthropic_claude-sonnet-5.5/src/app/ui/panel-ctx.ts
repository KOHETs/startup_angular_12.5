import { computed, Signal, signal, WritableSignal } from '@angular/core';
import { ActorId, EventState, Result } from '../domain';
import { EventStore } from './store';

export interface Feedback {
  kind: 'ok' | 'error';
  text: string;
  /** 古い画面からの操作が拒否されたとき、画面を開いた後に何が変わったか */
  changes: string[];
}

/**
 * 操作パネル1つぶんの文脈。frozen が入っていると、そのパネルは「固定した時点の古い画面」を表示し続ける。
 * 操作は常に最新状態に対して検証されるので、古い画面からの承諾・欠席扱い・公開は拒否されうる。
 */
export class PanelCtx {
  readonly feedback: WritableSignal<Feedback | null> = signal(null);
  readonly view: Signal<EventState>;
  readonly seenRev: Signal<number>;
  readonly isStale: Signal<boolean>;

  constructor(
    readonly store: EventStore,
    readonly viewer: Signal<ActorId>,
    readonly frozen: Signal<EventState | null>,
  ) {
    this.view = computed(() => this.frozen() ?? this.store.state());
    this.seenRev = computed(() => this.view().rev);
    this.isStale = computed(() => this.frozen() !== null && this.frozen()!.rev !== this.store.state().rev);
  }

  run<T>(label: string, fn: (s: EventState) => Result<T>): Result<T> {
    const r = this.store.dispatch(fn);
    this.feedback.set(r.ok ? { kind: 'ok', text: `${label}：完了`, changes: [] } : { kind: 'error', text: `${label}：できませんでした — ${r.message}`, changes: r.changes });
    return r;
  }

  /** 実行せずに「いまこの操作ができるか」を調べる（画面の活性/非活性と理由の表示用）。 */
  gate(fn: (s: EventState) => Result<unknown>): { ok: boolean; reason: string } {
    const r = fn(structuredClone(this.view()));
    return r.ok ? { ok: true, reason: '' } : { ok: false, reason: r.message };
  }
}
