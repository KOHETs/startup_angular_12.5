import { Component, computed, inject, signal } from '@angular/core';
import { AppStore } from './state/app-store';
import { EVENT_TITLE, fmtTime } from './core/models';
import { phaseLabel, phases, currentCapabilities } from './core/engine';
import { PRESET_LABELS, PresetId } from './core/fixtures';
import { DashboardView } from './views/dashboard.view';
import { ParticipantView } from './views/participant.view';
import { StaffRecruitView } from './views/staff-recruit.view';
import { VenueView } from './views/venue.view';
import { ReceptionView } from './views/reception.view';
import { StaleDemoView } from './views/stale-demo.view';
import { HistoryView } from './views/history.view';

type TabId = 'dashboard' | 'participant' | 'staff' | 'venue' | 'reception' | 'stale' | 'history';

@Component({
  selector: 'app-root',
  imports: [DashboardView, ParticipantView, StaffRecruitView, VenueView, ReceptionView, StaleDemoView, HistoryView],
  template: `
    <header class="app-header">
      <div>
        <h1>{{ title }}</h1>
        <div class="sub">募集開始〜当日受付を一通り試せるデモ(実データなし・アプリ内通知/履歴/保存つき)</div>
      </div>
      <div class="clock-box">
        <span class="sub">デモ時刻</span>
        <span class="clock-display">{{ clockText() }}</span>
        <button class="btn small" (click)="store.advanceClock(1)" title="engine.ts › advanceTime">+1分</button>
        <button class="btn small" (click)="store.advanceClock(10)" title="engine.ts › advanceTime">+10分</button>
        <button class="btn small" (click)="store.advanceClock(30)" title="engine.ts › advanceTime">+30分</button>
        <span class="sub">|</span>
        <button class="btn small" (click)="preset('standard')" title="fixtures.ts › buildPreset">初期状態に戻す</button>
        <button class="btn small" (click)="preset('lottery')" title="fixtures.ts › buildPreset">抽選デモ</button>
        <button class="btn small" (click)="preset('reception')" title="fixtures.ts › buildPreset">受付デモ</button>
      </div>
    </header>

    <div class="actor-bar">
      <span class="small muted">操作する人:</span>
      @for (p of people(); track p.id) {
        <button class="actor-chip" [class.staff]="p.kind === 'staff'" [class.active]="store.actorId() === p.id"
                (click)="store.setActor(p.id)" [title]="p.appNumber + ' ' + p.name">
          {{ p.name }}
        </button>
      }
      <span class="spacer"></span>
      <span class="badge" [class.info]="isRecruiting()" [class.warn]="!isRecruiting()">{{ phaseText() }}</span>
    </div>

    <nav class="tabs">
      @for (t of tabDefs; track t.id) {
        <button class="tab-btn" [class.active]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}</button>
      }
    </nav>

    <main class="content">
      @switch (tab()) {
        @case ('dashboard') { <app-dashboard [goParticipant]="goParticipant" /> }
        @case ('participant') { <app-participant /> }
        @case ('staff') { <app-staff-recruit /> }
        @case ('venue') { <app-venue /> }
        @case ('reception') { <app-reception /> }
        @case ('stale') { <app-stale-demo /> }
        @case ('history') { <app-history /> }
      }
    </main>

    @if (store.lastResult(); as t) {
      <div class="toast" [class.ok]="t.ok" [class.err]="!t.ok" (click)="store.dismissToast()" role="status">
        @if (t.ok) { ✔ } @else { ✘ } {{ t.message }}
        @if (!t.ok && t.code) { <div class="small mono">code: {{ t.code }}</div> }
        <div class="small muted">クリックで閉じる</div>
      </div>
    }
  `,
})
export class App {
  readonly store = inject(AppStore);
  readonly title = EVENT_TITLE;
  readonly tab = signal<TabId>('dashboard');

  readonly tabDefs: { id: TabId; label: string }[] = [
    { id: 'dashboard', label: 'ダッシュボード' },
    { id: 'participant', label: '参加者' },
    { id: 'staff', label: '運営・募集' },
    { id: 'venue', label: '運営・開催変更' },
    { id: 'reception', label: '運営・当日受付' },
    { id: 'stale', label: '古い画面のデモ(2パネル)' },
    { id: 'history', label: '履歴・コード対応表' },
  ];

  readonly people = computed(() => this.store.state().people);
  readonly clockText = computed(() => fmtTime(this.store.state().clock));
  readonly phaseText = computed(() => phaseLabel(this.store.state()));
  readonly isRecruiting = computed(() => phases(this.store.state()).recruiting);

  preset(p: PresetId) {
    this.store.loadPreset(p);
  }

  goParticipant = () => this.tab.set('participant');
}
