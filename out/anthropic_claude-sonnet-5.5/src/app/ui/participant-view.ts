import { Component, computed, input } from '@angular/core';
import {
  acceptOffer,
  applyBody,
  applyHandsOn,
  cancelBody,
  cancelHandsOnEntry,
  declineOffer,
  Entry,
  EventState,
  fmt,
  markRead,
  PersonId,
  personLabel,
  Result,
  SLOT_LABEL,
  STATUS_LABEL,
  switchRoute,
} from '../domain';
import { PanelCtx } from './panel-ctx';
import { RefTag } from './ref-tag';

interface ActionDesc {
  key: string;
  label: string;
  ref: string;
  fn: (s: EventState) => Result<unknown>;
  gate: { ok: boolean; reason: string };
}

@Component({
  selector: 'app-participant-view',
  imports: [RefTag],
  templateUrl: './participant-view.html',
})
export class ParticipantView {
  readonly ctx = input.required<PanelCtx>();
  readonly person = input.required<PersonId>();

  protected readonly label = personLabel;
  protected readonly fmt = fmt;
  protected readonly slotLabel = SLOT_LABEL;
  protected readonly statusLabel = STATUS_LABEL;

  protected readonly s = computed(() => this.ctx().view());

  /** この人の申込（本体・ハンズオン）を新しい順に */
  protected readonly myEntries = computed<Entry[]>(() =>
    this.s()
      .entries.filter((e) => e.personId === this.person())
      .slice()
      .reverse(),
  );

  protected readonly notifications = computed(() =>
    this.s()
      .notifications.filter((n) => n.personId === this.person())
      .slice()
      .reverse(),
  );
  protected readonly unread = computed(() => this.notifications().filter((n) => !n.read).length);

  protected readonly venueNotices = computed(() => this.s().announcements.slice().reverse());

  /** いま実行できる操作（できないものは理由つき）。gate は画面が持っている状態で判定する。 */
  protected readonly actions = computed<ActionDesc[]>(() => {
    const ctx = this.ctx();
    const p = this.person();
    const s = this.s();
    const lottery = s.config.onsiteMode === 'lottery' && !s.lottery.published;
    const defs: Omit<ActionDesc, 'gate'>[] = [
      {
        key: 'applyOnsite',
        label: lottery ? '現地一般枠に抽選応募' : '現地一般枠に申込（先着）',
        ref: 'registration.ts › applyBody',
        fn: (st) => applyBody(st, { personId: p, route: 'onsite' }),
      },
      { key: 'applyOnline', label: 'オンライン枠に申込（先着）', ref: 'registration.ts › applyBody', fn: (st) => applyBody(st, { personId: p, route: 'online' }) },
      { key: 'cancel', label: '申込をキャンセル', ref: 'registration.ts › cancelBody', fn: (st) => cancelBody(st, { personId: p, seenRev: ctx.seenRev() }) },
      { key: 'toOnline', label: '現地 → オンラインに変更', ref: 'registration.ts › switchRoute', fn: (st) => switchRoute(st, { personId: p, to: 'online' }) },
      { key: 'toOnsite', label: 'オンライン → 現地に変更', ref: 'registration.ts › switchRoute', fn: (st) => switchRoute(st, { personId: p, to: 'onsite' }) },
      { key: 'applyHx', label: 'ハンズオンXに申込', ref: 'handson.ts › applyHandsOn', fn: (st) => applyHandsOn(st, { personId: p, slot: 'hx' }) },
      { key: 'applyHy', label: 'ハンズオンYに申込', ref: 'handson.ts › applyHandsOn', fn: (st) => applyHandsOn(st, { personId: p, slot: 'hy' }) },
      { key: 'cancelHx', label: 'ハンズオンXだけキャンセル', ref: 'handson.ts › cancelHandsOnEntry', fn: (st) => cancelHandsOnEntry(st, { personId: p, slot: 'hx' }) },
      { key: 'cancelHy', label: 'ハンズオンYだけキャンセル', ref: 'handson.ts › cancelHandsOnEntry', fn: (st) => cancelHandsOnEntry(st, { personId: p, slot: 'hy' }) },
    ];
    return defs.map((d) => ({ ...d, gate: ctx.gate(d.fn) }));
  });

  protected run(a: ActionDesc): void {
    this.ctx().run(a.label, a.fn);
  }

  protected accept(offerId: string): void {
    const ctx = this.ctx();
    ctx.run(`案内 ${offerId} を承諾`, (st) => acceptOffer(st, { personId: this.person(), offerId, seenRev: ctx.seenRev() }));
  }

  protected decline(offerId: string): void {
    const ctx = this.ctx();
    ctx.run(`案内 ${offerId} を辞退`, (st) => declineOffer(st, { personId: this.person(), offerId, seenRev: ctx.seenRev() }));
  }

  protected read(notificationId?: string): void {
    this.ctx().run('既読', (st) => markRead(st, { personId: this.person(), notificationId }));
  }

  protected answerLabel(a: string | null): string {
    const map: Record<string, string> = { accepted: '承諾済み', declined: '辞退済み', expired: '期限切れ', voided: '無効', closed: '締切で終了' };
    return a ? (map[a] ?? a) : '未回答';
  }

  protected offerOpen(offerId: string | undefined): boolean {
    return !!offerId && this.s().offers[offerId]?.status === 'open';
  }
}
