import { Component, computed, inject } from '@angular/core';
import { OFFER_STATUS_LABEL, SLOT_LABEL, hhmm, statusLabel } from '../domain/labels';
import {
  HANDSON_SLOTS,
  Offer,
  activeHandsonEntries,
  activeMainEntry,
  findOffer,
} from '../domain/model';
import { seatUsage } from '../domain/seats';
import { handsonActions, mainActions, queuePosition } from '../domain/views';
import { PanelContext } from '../state/panel-context';
import { ActionList } from './action-list';
import { CodeRef } from './code-ref';

@Component({
  selector: 'app-participant-view',
  imports: [ActionList, CodeRef],
  templateUrl: './participant-view.html',
})
export class ParticipantView {
  protected readonly ctx = inject(PanelContext);
  private readonly s = this.ctx.view;
  private readonly id = this.ctx.actorId;

  protected readonly hhmm = hhmm;
  protected readonly slotLabel = SLOT_LABEL;
  protected readonly notice = computed(() => this.s().notices.at(-1));
  protected readonly onlineOnly = computed(() => this.s().onlineOnly);
  protected readonly venue = computed(() => this.s().venue);

  protected readonly main = computed(() => {
    const s = this.s();
    const entry = activeMainEntry(s, this.id());
    if (!entry) return null;
    const offer = entry.offerId ? findOffer(s, entry.offerId) : undefined;
    return {
      entry,
      slot: SLOT_LABEL[entry.slot],
      status: statusLabel(entry),
      position: queuePosition(s, entry),
      deadline: entry.status === 'offered' && offer ? hhmm(offer.expiresAt) : null,
    };
  });
  protected readonly mainActions = computed(() => mainActions(this.s(), this.id()));

  protected readonly handson = computed(() => {
    const s = this.s();
    const mine = activeHandsonEntries(s, this.id());
    return HANDSON_SLOTS.map((slot) => {
      const entry = mine.find((e) => e.slot === slot);
      const offer = entry?.offerId ? findOffer(s, entry.offerId) : undefined;
      const usage = seatUsage(s, slot);
      return {
        slot,
        label: SLOT_LABEL[slot],
        cancelled: s.slots[slot].cancelled,
        usage,
        status: entry ? statusLabel(entry) : '未申込',
        entryId: entry?.id,
        position: entry ? queuePosition(s, entry) : 0,
        deadline: entry?.status === 'offered' && offer ? hhmm(offer.expiresAt) : null,
        actions: handsonActions(s, this.id(), slot),
      };
    });
  });

  protected readonly notifications = computed(() => {
    const s = this.s();
    return s.notifications
      .filter((n) => n.personId === this.id())
      .map((n) => ({ n, offer: n.offerId ? findOffer(s, n.offerId) : undefined }))
      .reverse();
  });
  protected readonly unread = computed(
    () => this.notifications().filter((x) => !x.n.readAt).length,
  );

  protected offerState(o: Offer): string {
    return o.status === 'pending'
      ? `回答待ち(${hhmm(o.expiresAt)} より前)`
      : `回答: ${OFFER_STATUS_LABEL[o.status]}`;
  }

  protected respond(offerId: string, accept: boolean): void {
    this.ctx.run({ type: 'respondOffer', offerId, accept });
  }

  protected read(notificationId: string): void {
    this.ctx.run({ type: 'markRead', notificationId });
  }
}
