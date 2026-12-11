import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActionResult, ScenarioId } from './core/models';
import { MeetupStore } from './state/meetup-store.service';
import { CheckinPanelComponent } from './components/checkin-panel';
import { HistoryPanelComponent } from './components/history-panel';
import { ParticipantPanelComponent } from './components/participant-panel';
import { SimulatorPanelComponent } from './components/simulator-panel';
import { StaffPanelComponent } from './components/staff-panel';

type TabId = 'participant' | 'staff' | 'checkin' | 'history' | 'simulator';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    ParticipantPanelComponent,
    StaffPanelComponent,
    CheckinPanelComponent,
    HistoryPanelComponent,
    SimulatorPanelComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
})
export class App {
  readonly store = inject(MeetupStore);
  readonly tab = signal<TabId>('participant');
  readonly globalMessage = signal<ActionResult | null>(null);
  readonly users = computed(() => this.store.state().users);
  readonly current = this.store.currentUser;
  readonly event = computed(() => this.store.state().event);
  readonly phase = computed(() => {
    const now = this.store.state().now;
    const event = this.event();
    if (event.venueOnlineOnly) {
      return 'オンラインのみ開催';
    }
    if (now < event.recruitmentStart) {
      return '募集開始前';
    }
    if (now < event.recruitmentClose && !event.closedAt) {
      return '募集中';
    }
    if (now < event.checkInStart) {
      return '募集締切・受付開始前';
    }
    if (now < event.daySlotRelease) {
      return '受付中';
    }
    return '受付中・当日枠開放';
  });

  readonly tabs: { id: TabId; label: string; hint: string }[] = [
    { id: 'participant', label: '参加者', hint: '申込・通知・待ち' },
    { id: 'staff', label: '運営', hint: '募集状況・抽選・招待・開催変更' },
    { id: 'checkin', label: '受付', hint: '検索・一括・欠席・当日枠' },
    { id: 'history', label: '履歴', hint: '操作履歴' },
    { id: 'simulator', label: 'デモ・古い画面', hint: '90秒デモ・競合' },
  ];

  selectTab(tab: TabId): void {
    this.tab.set(tab);
    if ((tab === 'staff' || tab === 'checkin') && this.current().role !== 'staff') {
      this.store.switchUser('staff1');
    }
    if (tab === 'participant' && this.current().role !== 'participant') {
      this.store.switchUser('A');
    }
  }

  selectUser(userId: string): void {
    this.store.switchUser(userId);
    const user = this.users().find((u) => u.id === userId);
    if (user?.role === 'staff' && this.tab() === 'participant') {
      this.tab.set('staff');
    } else if (user?.role === 'participant' && (this.tab() === 'staff' || this.tab() === 'checkin')) {
      this.tab.set('participant');
    }
  }

  onUserChange(event: Event): void {
    this.selectUser((event.target as HTMLSelectElement).value);
  }

  onScenarioChange(event: Event): void {
    const scenario = (event.target as HTMLSelectElement).value as ScenarioId;
    this.store.setScenario(scenario);
    this.globalMessage.set({ ok: true, message: `シナリオ「${this.scenarioLabel(scenario)}」を読み込みました。` });
    if (scenario === 'lottery') {
      this.tab.set('staff');
    } else if (scenario === 'checkin') {
      this.tab.set('checkin');
    } else {
      this.tab.set('participant');
    }
  }

  scenarioLabel(scenario: ScenarioId): string {
    switch (scenario) {
      case 'demo':
        return 'デモ（90秒）';
      case 'lottery':
        return '抽選';
      case 'checkin':
        return '受付';
    }
  }

  advance(minutes: number): void {
    const result = this.store.advance(minutes);
    this.globalMessage.set(result);
  }

  reset(): void {
    this.store.resetDemo();
    this.tab.set('participant');
    this.globalMessage.set({ ok: true, message: 'デモデータを初期状態（18:00）に戻しました。' });
  }

  dismiss(): void {
    this.globalMessage.set(null);
  }

  roleLabel(role: 'participant' | 'staff'): string {
    return role === 'staff' ? '運営' : '参加者';
  }
}
