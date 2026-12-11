import { Injectable, signal } from '@angular/core';
import { demoState, lotteryState, Scenario } from './domain/seed';
import { Outcome, State } from './domain/types';

const STORAGE_KEY = 'kaigi-checkin:v1';

export interface Feedback {
  ok: boolean;
  message: string;
  details: string[];
  /** 古い画面からの操作が拒否された場合に、表示時点以降に何が変わったか */
  changes: string[];
}

function load(): State {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as State;
      if (s && Array.isArray(s.entries) && s.settings && s.slots) return s;
    }
  } catch {
    // 壊れた保存データは初期化する
  }
  return demoState();
}

/**
 * アプリの唯一の状態置き場。操作は engine の純粋関数を通し、結果を signal に反映して保存する。
 */
@Injectable({ providedIn: 'root' })
export class Store {
  readonly state = signal<State>(load());
  readonly feedback = signal<Feedback | null>(null);

  /** 操作を実行する。since を渡すと、拒否時に since 以降の変更一覧を返す（古い画面の検知用） */
  run(fn: (s: State) => Outcome, since?: number): Outcome {
    const o = fn(this.state());
    this.state.set(o.state);
    this.save(o.state);
    const changes =
      !o.ok && since !== undefined
        ? o.state.history
            .filter((h) => h.outcome === 'ok' && h.version > since)
            .map((h) => `v${h.version} ${h.action}`)
        : [];
    this.feedback.set({ ok: o.ok, message: o.message, details: o.details ?? [], changes });
    return o;
  }

  markRead(id: string): void {
    const next = structuredClone(this.state());
    const n = next.notifications.find((x) => x.id === id);
    if (!n || n.read) return;
    n.read = true;
    this.state.set(next);
    this.save(next);
  }

  loadScenario(kind: Scenario): void {
    const s = kind === 'lottery' ? lotteryState() : demoState();
    this.state.set(s);
    this.save(s);
    this.feedback.set({
      ok: true,
      message: kind === 'lottery' ? '抽選デモデータに戻しました' : 'デモデータ（初期状態）に戻しました',
      details: [],
      changes: [],
    });
  }

  private save(s: State): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    } catch {
      // 保存できない環境では状態はメモリ上のみ
    }
  }
}
