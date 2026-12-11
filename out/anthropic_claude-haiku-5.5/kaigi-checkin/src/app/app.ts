import { Component, computed, inject, signal } from '@angular/core';
import { advance } from './domain/engine';
import { fmt } from './domain/time';
import { OrganizerView } from './organizer-view';
import { ParticipantView } from './participant-view';
import { Store } from './store';

/**
 * アプリの外枠。デモ時計（1/10/30分）、データの初期化、参加者画面と運営画面の切り替えを持つ。
 */
@Component({
  selector: 'app-root',
  imports: [ParticipantView, OrganizerView],
  template: `
    <header class="top">
      <div>
        <h1>技術勉強会 受付管理デモ</h1>
        <div class="muted">架空データ・外部通信なし。状態はこのブラウザの localStorage に保存されます。</div>
      </div>
      <nav class="tabs">
        <button [class.on]="mode() === 'participant'" (click)="mode.set('participant')">参加者</button>
        <button [class.on]="mode() === 'organizer'" (click)="mode.set('organizer')">運営</button>
      </nav>
    </header>

    <section class="clock">
      <div>
        <span class="big">{{ clock() }}</span>
        <span class="muted">（JST）　{{ phase() }}</span>
      </div>
      <div class="muted">{{ milestones() }}</div>
      <div class="actions">
        <button (click)="tick(1)">+1分</button>
        <button (click)="tick(10)">+10分</button>
        <button (click)="tick(30)">+30分</button>
        <button (click)="reset('demo')">デモデータを初期化</button>
        <button (click)="reset('lottery')">抽選デモデータ</button>
      </div>
    </section>

    @if (store.feedback(); as f) {
      <section class="feedback" [class.ng]="!f.ok">
        <strong>{{ f.ok ? '完了' : '拒否' }}：</strong>{{ f.message }}
        @if (f.details.length) {
          <ul>@for (d of f.details; track $index) { <li>{{ d }}</li> }</ul>
        }
        @if (f.changes.length) {
          <div><strong>表示時点より後に次の変更がありました：</strong>
            @for (c of f.changes; track $index) { <span class="chip">{{ c }}</span> }
          </div>
        }
      </section>
    }

    @if (mode() === 'participant') {
      <app-participant-view />
    } @else {
      <app-organizer-view />
    }

    <footer class="muted">
      コード対応：このアプリは「画面 → 関数名 → src/app/domain/*.ts」の順で追えます。
      業務ルールは domain/engine.ts に集約し、UI は呼び出しと表示のみ。
    </footer>
  `,
})
export class App {
  readonly store = inject(Store);
  readonly mode = signal<'participant' | 'organizer'>('participant');

  readonly clock = computed(() => fmt(this.store.state().clock));

  readonly phase = computed(() => {
    const s = this.store.state();
    const t = s.clock;
    const st = s.settings;
    if (t < st.openAt) return '募集開始前';
    if (t < st.closeAt) return '募集中（先着・抽選・キャンセル待ち）';
    if (t < st.checkinOpenAt) return '募集締切後・受付開始前';
    if (t < st.sameDayAt) return '受付中（現地確定者のチェックイン）';
    return '当日受付枠の開放後（欠席扱い・飛び入り可）';
  });

  readonly milestones = computed(() => {
    const st = this.store.state().settings;
    return `募集 ${fmt(st.openAt)}〜${fmt(st.closeAt)} / 受付開始 ${fmt(st.checkinOpenAt)} / 当日枠 ${fmt(st.sameDayAt)}`;
  });

  tick(minutes: number): void {
    this.store.run((s) => advance(s, minutes, 'デモ時計'));
  }

  reset(kind: 'demo' | 'lottery'): void {
    this.store.loadScenario(kind);
  }
}
