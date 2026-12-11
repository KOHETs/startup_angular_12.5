import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { ActorId, isStaff, PEOPLE, PersonId, STAFF } from '../domain';
import { EventState } from '../domain';
import { PanelCtx } from './panel-ctx';
import { ParticipantView } from './participant-view';
import { StaffView } from './staff-view';
import { EventStore } from './store';

/**
 * 操作パネル。参加者A〜H・運営スタッフ2人のどれかとして操作する。
 * 「この画面を固定」すると、その時点の状態を表示し続ける（＝古い画面）。そこから承諾・公開・欠席扱いを
 * 押すと、操作は最新状態に対して検証されて拒否される。2つのパネルで再現できる。
 */
@Component({
  selector: 'app-panel',
  imports: [ParticipantView, StaffView],
  templateUrl: './panel.html',
})
export class Panel {
  protected readonly store = inject(EventStore);
  readonly title = input.required<string>();
  readonly initialViewer = input.required<ActorId>();

  protected readonly viewer = linkedSignal<ActorId>(() => this.initialViewer());
  protected readonly frozen = signal<EventState | null>(null);
  protected readonly ctx = new PanelCtx(this.store, this.viewer, this.frozen);

  protected readonly people = PEOPLE;
  protected readonly staff = STAFF;
  protected readonly isStaffViewer = computed(() => isStaff(this.viewer()));
  protected readonly person = computed(() => this.viewer() as PersonId);

  protected setViewer(v: string): void {
    this.viewer.set(v as ActorId);
    this.ctx.feedback.set(null);
  }

  protected toggleFreeze(): void {
    this.frozen.set(this.frozen() ? null : structuredClone(this.store.state()));
    this.ctx.feedback.set(null);
  }

  protected refresh(): void {
    this.frozen.set(structuredClone(this.store.state()));
  }
}
