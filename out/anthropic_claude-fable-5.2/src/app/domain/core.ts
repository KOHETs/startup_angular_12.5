import { END_REASON_LABEL, SLOT_LABEL, hhmm, statusLabel } from './labels';
import {
  Actor,
  AppState,
  EndReason,
  Entry,
  EntryStatus,
  MIN,
  NotificationKind,
  OFFER_MINUTES,
  Offer,
  OfferStatus,
  Operation,
  QUEUE_SLOTS,
  Result,
  SlotId,
  activeHandsonEntries,
  findOffer,
  holdsSeat,
  isHandson,
  isOnsiteMain,
  personTag,
  waitingQueue,
} from './model';
import { seatUsage } from './seats';

export type Rejected = Extract<Result, { ok: false }>;

/** Thrown by handlers; `execute` discards the draft so a rejected command changes nothing. */
export class Rejection extends Error {
  constructor(readonly result: Rejected) {
    super(result.message);
  }
}

export function reject(code: string, message: string, changes?: string[], data?: unknown): never {
  throw new Rejection({ ok: false, code, message, changes, data });
}

export const ok = (message: string, extra: { noop?: boolean; data?: unknown } = {}): Result => ({
  ok: true,
  message,
  ...extra,
});

/** One command = one draft state + one history record that collects its ripple effects. */
export interface Ctx {
  s: AppState;
  op: Operation;
  actor: Actor;
}

export function nextId(s: AppState, key: keyof AppState['counters'], prefix: string): string {
  s.counters[key] += 1;
  return `${prefix}-${String(s.counters[key]).padStart(4, '0')}`;
}

export function newOperation(s: AppState, actor: Actor, command: string, title: string): Operation {
  return {
    id: nextId(s, 'op', 'OP'),
    at: s.now,
    actor,
    command,
    title,
    outcome: 'ok',
    message: '',
    effects: [],
  };
}

export function effect(ctx: Ctx, text: string, slot?: SlotId, personId?: string): void {
  ctx.op.effects.push({ text, slot, personId });
}

export function notify(
  ctx: Ctx,
  personId: string,
  kind: NotificationKind,
  title: string,
  body: string,
  offerId?: string,
): void {
  ctx.s.notifications.push({
    id: nextId(ctx.s, 'notification', 'N'),
    personId,
    at: ctx.s.now,
    kind,
    title,
    body,
    offerId,
  });
  effect(ctx, `${personTag(ctx.s, personId)} へ通知「${title}」`, undefined, personId);
}

// ------------------------------------------------------------------ rules

export function registrationBlock(s: AppState): string | null {
  if (s.now < s.schedule.openAt) return `募集開始前です(開始 ${hhmm(s.schedule.openAt)})`;
  if (s.now >= s.schedule.closeAt) return `募集は締め切りました(締切 ${hhmm(s.schedule.closeAt)})`;
  return null;
}

export const lotteryPending = (s: AppState): boolean =>
  s.generalMode === 'lottery' && !s.lottery.published;

/** Why automatic promotion is stopped for a slot, or null when it runs. */
export function promotionBlock(s: AppState, slot: SlotId): string | null {
  const reg = registrationBlock(s);
  if (reg) return reg;
  if (slot === 'walkin' || slot === 'reserved') return 'この枠に待ち列はありません';
  if (s.slots[slot].cancelled) return `${SLOT_LABEL[slot]}は中止されました`;
  if (s.onlineOnly && slot !== 'online') return '現地開催は取りやめになりました';
  if (slot === 'general' && lotteryPending(s)) return '抽選結果の公開前です';
  return null;
}

/** A newcomer may take a seat directly only if nobody is already waiting for it. */
export function canConfirmDirectly(s: AppState, slot: SlotId): boolean {
  const u = seatUsage(s, slot);
  return u.free > 0 && u.waiting === 0;
}

// ------------------------------------------------------------- transitions

export function createEntry(ctx: Ctx, personId: string, slot: SlotId, status: EntryStatus): Entry {
  const s = ctx.s;
  s.counters.seq += 1;
  const entry: Entry = {
    id: isHandson(slot) ? nextId(s, 'handson', 'H') : nextId(s, 'main', 'R'),
    personId,
    slot,
    status,
    seq: s.counters.seq,
    createdAt: s.now,
  };
  s.entries.push(entry);
  return entry;
}

export function confirmEntry(
  ctx: Ctx,
  entry: Entry,
  note: { kind: NotificationKind; title: string; body: string } | null = {
    kind: 'confirmed',
    title: `${SLOT_LABEL[entry.slot]}が確定しました`,
    body: `申込番号 ${entry.id}。`,
  },
): void {
  const s = ctx.s;
  entry.status = 'confirmed';
  entry.confirmedAt = s.now;
  effect(
    ctx,
    `${SLOT_LABEL[entry.slot]}: ${personTag(s, entry.personId)} を確定(${entry.id})`,
    entry.slot,
    entry.personId,
  );
  if (note) notify(ctx, entry.personId, note.kind, note.title, note.body);

  if (isHandson(entry.slot)) {
    // Only one hands-on can be confirmed: drop the person's wait / hold in the other
    // one right here so the freed hold is re-offered by settle() in the same command.
    for (const other of activeHandsonEntries(s, entry.personId)) {
      if (other.id !== entry.id) endEntry(ctx, other, 'otherHandsonConfirmed');
    }
  }
}

/**
 * Ends an entry and releases whatever it held. This is the only way an entry leaves a
 * slot, which is why leaving on-site participation always cascades to hands-on here
 * instead of in each caller (cancel, switch, decline, expiry, online-only, ...).
 */
export function endEntry(
  ctx: Ctx,
  entry: Entry,
  reason: EndReason,
  offerStatus: OfferStatus = 'closed',
): void {
  const s = ctx.s;
  const before = statusLabel(entry);
  const released = holdsSeat(entry);

  const offer = entry.offerId ? findOffer(s, entry.offerId) : undefined;
  if (offer && offer.status === 'pending') {
    offer.status = offerStatus;
    offer.resolvedAt = s.now;
  }
  entry.status = 'ended';
  entry.endReason = reason;
  entry.endedAt = s.now;
  effect(
    ctx,
    `${SLOT_LABEL[entry.slot]}: ${personTag(s, entry.personId)} の「${before}」を終了(${END_REASON_LABEL[reason]})` +
      (released ? ' → 1席解放' : ''),
    entry.slot,
    entry.personId,
  );

  if (isOnsiteMain(entry.slot)) {
    for (const h of activeHandsonEntries(s, entry.personId)) endEntry(ctx, h, 'leftOnsite');
  }
}

export function issueOffer(ctx: Ctx, entry: Entry, kind: Offer['kind'], expiresAt: number): Offer {
  const s = ctx.s;
  const offer: Offer = {
    id: nextId(s, 'offer', 'O'),
    entryId: entry.id,
    personId: entry.personId,
    slot: entry.slot,
    kind,
    issuedAt: s.now,
    expiresAt,
    status: 'pending',
  };
  s.offers.push(offer);
  entry.status = 'offered';
  entry.offerId = offer.id;
  const label = SLOT_LABEL[entry.slot];
  const what = kind === 'invite' ? '招待' : '繰り上げ案内';
  effect(
    ctx,
    `${label}: ${personTag(s, entry.personId)} へ${what} ${offer.id} を発行(期限 ${hhmm(expiresAt)})・1席取り置き`,
    entry.slot,
    entry.personId,
  );
  notify(
    ctx,
    entry.personId,
    kind === 'invite' ? 'invite' : 'promotion',
    kind === 'invite' ? `${label}への招待` : `${label}に空きが出ました`,
    `${hhmm(expiresAt)} より前に承諾してください(期限ちょうどは受け付けません)。案内番号 ${offer.id}。`,
    offer.id,
  );
  return offer;
}

/** Offers free seats of one slot to the head of its queue, one seat per offer. */
export function fillSlot(ctx: Ctx, slot: SlotId): void {
  const s = ctx.s;
  for (;;) {
    if (promotionBlock(s, slot)) return;
    if (seatUsage(s, slot).free <= 0) return;
    const next = waitingQueue(s, slot)[0];
    if (!next) return;
    issueOffer(ctx, next, 'promotion', Math.min(s.now + OFFER_MINUTES * MIN, s.schedule.closeAt));
  }
}

/**
 * Runs after every accepted command and every clock event. Handlers only release
 * seats; they never decide who gets them. One pass over the slots is enough because
 * an offer holds a seat without freeing another one.
 */
export function settle(ctx: Ctx): void {
  for (const slot of QUEUE_SLOTS) fillSlot(ctx, slot);
}
