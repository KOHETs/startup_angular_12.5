import { Component, computed, inject, signal } from '@angular/core';
import { promotionBlock } from '../domain/core';
import { SLOT_LABEL, hhmm } from '../domain/labels';
import { LotteryPreview, lotteryBlock, previewLottery } from '../domain/lottery';
import {
  CAPACITY_SLOTS,
  CapacitySlotId,
  HandsonSlotId,
  SlotId,
  findEntry,
  findOffer,
  isHandson,
  personTag,
  waitingQueue,
} from '../domain/model';
import { seatUsage } from '../domain/seats';
import { generalModeBlock, inviteBlock } from '../domain/staff';
import { PanelContext } from '../state/panel-context';
import { CodeRef } from './code-ref';

@Component({
  selector: 'app-staff-recruit',
  imports: [CodeRef],
  templateUrl: './staff-recruit.html',
})
export class StaffRecruit {
  protected readonly ctx = inject(PanelContext);
  private readonly s = this.ctx.view;
  protected readonly hhmm = hhmm;

  protected readonly slots = computed(() => {
    const s = this.s();
    const all: SlotId[] = [...CAPACITY_SLOTS, 'walkin'];
    return all.map((slot) => {
      const of = (status: string) =>
        s.entries.filter((e) => e.slot === slot && e.status === status);
      return {
        slot,
        label: SLOT_LABEL[slot],
        editable: slot !== 'walkin',
        handson: isHandson(slot),
        cancelled: slot !== 'walkin' ? s.slots[slot].cancelled : undefined,
        usage: seatUsage(s, slot),
        stopped: slot === 'walkin' || slot === 'reserved' ? null : promotionBlock(s, slot),
        confirmed: of('confirmed').map(
          (e) => `${personTag(s, e.personId)}(${e.id})${e.checkedInAt ? ' 受付済' : ''}`,
        ),
        held: of('offered').map((e) => {
          const o = e.offerId ? findOffer(s, e.offerId) : undefined;
          return `${personTag(s, e.personId)}(期限 ${o ? hhmm(o.expiresAt) : '—'})`;
        }),
        waiting: waitingQueue(s, slot).map(
          (e) => `${personTag(s, e.personId)}${e.lotteryRank ? `(抽選順位${e.lotteryRank})` : ''}`,
        ),
        applied: of('applied').map((e) => personTag(s, e.personId)),
        noShow: of('noShow').map((e) => personTag(s, e.personId)),
      };
    });
  });

  // ---- lottery
  protected readonly mode = computed(() => this.s().generalMode);
  protected readonly modeBlock = computed(() => generalModeBlock(this.s()));
  protected readonly lotteryBlock = computed(() => lotteryBlock(this.s()));
  protected readonly seed = computed(() => this.s().lottery.seed);
  /** Snapshot taken when the staff member pressed "preview"; it does not follow later changes. */
  protected readonly preview = signal<LotteryPreview | null>(null);
  protected readonly previewRows = computed(() => {
    const p = this.preview();
    return p ? this.rows(p.order, p.token.winnerCount) : [];
  });
  protected readonly published = computed(() => {
    const p = this.s().lottery.published;
    return p ? { at: hhmm(p.at), seed: p.seed, rows: this.rows(p.order, p.winnerCount) } : null;
  });

  private rows(order: string[], winners: number) {
    const s = this.s();
    return order.map((id, i) => {
      const e = findEntry(s, id);
      return {
        rank: i + 1,
        who: e ? personTag(s, e.personId) : id,
        id,
        result: i < winners ? '当選(確定)' : `落選・待ち${i - winners + 1}番目`,
        win: i < winners,
      };
    });
  }

  protected setMode(mode: 'fcfs' | 'lottery'): void {
    this.ctx.run({ type: 'setGeneralMode', mode });
  }

  protected saveSeed(seed: string): void {
    this.ctx.run({ type: 'setLotterySeed', seed });
  }

  protected doPreview(): void {
    this.preview.set(previewLottery(this.s()));
  }

  protected publish(): void {
    const p = this.preview();
    if (p) this.ctx.run({ type: 'publishLottery', preview: p.token });
  }

  // ---- capacity / reserved / hands-on
  protected readonly invitee = signal('F');
  protected readonly inviteBlock = computed(() => inviteBlock(this.s(), this.invitee()));
  protected readonly persons = computed(() => this.s().persons);
  protected readonly unusedReserved = computed(() => seatUsage(this.s(), 'reserved').free);

  protected setCapacity(slot: SlotId, value: string): void {
    this.ctx.run({ type: 'setCapacity', slot: slot as CapacitySlotId, capacity: Number(value) });
  }

  protected invite(minutes: string): void {
    this.ctx.run({ type: 'invite', personId: this.invitee(), minutes: Number(minutes) });
  }

  protected transfer(count: string): void {
    this.ctx.run({ type: 'transferReserved', count: Number(count) });
  }

  protected cancelHandson(slot: SlotId, reason: string): void {
    this.ctx.run({ type: 'cancelHandson', slot: slot as HandsonSlotId, reason });
  }
}
