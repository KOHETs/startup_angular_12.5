import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { EventStore } from './event-store';
import { type Actor, type Scenario, actorLabel, clock, isStaff, people, persons, recruitment } from './event-state';
import { ParticipantPanel } from './participant-panel';
import { StaffPanel, type StaffView } from './staff-panel';

@Component({
  selector: 'app-root',
  imports: [ParticipantPanel, StaffPanel],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly store = inject(EventStore);
  readonly state = this.store.state;
  readonly people = people;
  readonly persons = persons;
  readonly actorLabel = actorLabel;
  readonly isStaff = isStaff;
  readonly clock = clock;
  readonly recruitment = recruitment;
  readonly nav: { id: StaffView; label: string; icon: string }[] = [
    { id: 'overview', label: '募集・枠管理', icon: '▤' },
    { id: 'changes', label: '開催変更', icon: '◇' },
    { id: 'checkin', label: '当日受付', icon: '✓' },
    { id: 'history', label: '操作履歴', icon: '↺' },
  ];
  readonly actor = signal<Actor>(this.initialActor());
  readonly view = signal<StaffView>(this.actor() === 'staff2' ? 'checkin' : 'overview');
  readonly scenarios: Scenario[] = ['standard', 'setup', 'lottery', 'desk'];
  readonly pendingReset = signal<Scenario | null>(null);
  readonly feedback = signal('');
  readonly clockSteps = [1, 10, 30] as const;
  readonly scenarioLabels: Record<Scenario, string> = {
    standard: '基本デモに戻す', setup: '募集開始前デモに切替', lottery: '抽選デモに切替', desk: '受付デモに切替',
  };

  selectActor(actor: Actor) {
    if (this.actor() === actor) return;
    const wasStaff = isStaff(this.actor());
    this.actor.set(actor);
    sessionStorage.setItem('meetup-actor', actor);
    if (!wasStaff && isStaff(actor)) {
      this.view.set(this.state().time >= this.state().checkAt ? 'checkin' : 'overview');
    }
  }

  private initialActor(): Actor {
    const value = new URLSearchParams(location.search).get('actor') ?? sessionStorage.getItem('meetup-actor');
    const actors: Actor[] = [...persons, 'staff1', 'staff2'];
    return actors.find(actor => actor === value) ?? 'A';
  }

  async advance(minutes: 1 | 10 | 30) {
    try {
      await this.store.run(this.actor(), { kind: 'advance', minutes }, this.state().epoch);
      this.feedback.set(`デモ時刻を ${clock(this.state().time)} に進めました。`);
    } catch (error) {
      this.feedback.set(error instanceof Error ? error.message : '時計を進められませんでした');
    }
  }

  async reset(scenario: Scenario) {
    try {
      await this.store.reset(scenario);
      this.selectActor(scenario === 'standard' ? 'A' : 'staff1');
      this.view.set(scenario === 'desk' ? 'checkin' : 'overview');
      this.pendingReset.set(null);
      this.feedback.set('デモデータを切り替えました。');
    } catch (error) {
      this.feedback.set(error instanceof Error ? error.message : 'デモデータを保存できませんでした');
    }
  }

  phase() {
    const s = this.state();
    if (s.time < s.openAt) return '募集開始前';
    if (s.time < s.closeAt) return '募集中';
    if (s.onlineOnly) return 'オンライン開催';
    if (s.time >= s.walkAt) return '当日枠 開放可';
    if (s.time >= s.checkAt) return '受付中';
    return '募集締切';
  }
}
