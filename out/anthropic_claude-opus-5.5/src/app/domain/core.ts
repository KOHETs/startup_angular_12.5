import {
  CommandResult,
  Entry,
  EntryStatus,
  EventState,
  HANDSON_SLOTS,
  LogEffect,
  MAIN_SLOTS,
  Minute,
  NoticeKind,
  ONSITE_SLOTS,
  SlotKey,
} from './types';

export const HOLD_MINUTES = 10;

/** Statuses that count as "an active registration" for the one-route-per-person rule. */
export const ACTIVE: readonly EntryStatus[] = ['applied', 'waiting', 'offered', 'invited', 'confirmed'];
/** Statuses that occupy a seat. Offers/invitations hold a seat until answered. */
export const SEATED: readonly EntryStatus[] = ['offered', 'invited', 'confirmed'];

export const STATUS_LABEL: Record<EntryStatus, string> = {
  applied: '抽選応募中',
  waiting: 'キャンセル待ち',
  offered: '繰り上げ回答待ち',
  invited: '招待回答待ち',
  confirmed: '確定',
  absent: '欠席扱い',
  cancelled: 'キャンセル済み',
  declined: '辞退',
  expired: '期限切れ',
  ended: '終了',
};

export class DomainError extends Error {
  constructor(
    message: string,
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

export function hhmm(m: Minute): string {
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function personName(s: EventState, personId: string): string {
  return s.people.find((p) => p.id === personId)?.name ?? personId;
}

/** Short label used in logs: "A 青木 葵". */
export function who(s: EventState, personId: string): string {
  const p = s.people.find((x) => x.id === personId);
  return p ? `${p.id} ${p.name}` : personId;
}

export function slotLabel(s: EventState, slot: SlotKey): string {
  return s.slots[slot].label;
}

export function seated(s: EventState, slot: SlotKey): number {
  return s.entries.filter((e) => e.slot === slot && SEATED.includes(e.status)).length;
}

export function freeSeats(s: EventState, slot: SlotKey): number {
  return Math.max(0, s.slots[slot].capacity - seated(s, slot));
}

/** After a capacity cut, existing seats stay; this is how many are over the new capacity. */
export function overflow(s: EventState, slot: SlotKey): number {
  return Math.max(0, seated(s, slot) - s.slots[slot].capacity);
}

export function waitlist(s: EventState, slot: SlotKey): Entry[] {
  return s.entries
    .filter((e) => e.slot === slot && e.status === 'waiting')
    .sort((a, b) => (a.queueKey ?? 0) - (b.queueKey ?? 0));
}

export function isRecruiting(s: EventState): boolean {
  return s.now >= s.schedule.recruitStart && s.now < s.schedule.recruitEnd && !s.recruitClosed;
}

export function activeMainEntry(s: EventState, personId: string): Entry | undefined {
  return s.entries.find(
    (e) => e.personId === personId && MAIN_SLOTS.includes(e.slot) && ACTIVE.includes(e.status),
  );
}

export function confirmedOnsite(s: EventState, personId: string): Entry | undefined {
  return s.entries.find(
    (e) => e.personId === personId && ONSITE_SLOTS.includes(e.slot) && e.status === 'confirmed',
  );
}

export function lotteryPending(s: EventState): boolean {
  return s.generalMode === 'lottery' && !s.lottery;
}

/**
 * One command = one transaction on a cloned state. Every cascade (seat released, next person
 * offered, notice sent) is recorded as an effect so the history shows the whole chain under the
 * operation that caused it.
 */
export class Tx {
  readonly effects: LogEffect[] = [];
  reason?: string;

  constructor(
    readonly s: EventState,
    readonly actor: string,
  ) {}

  nextId(prefix: string): string {
    this.s.seq += 1;
    return `${prefix}${this.s.seq}`;
  }

  effect(text: string): void {
    this.effects.push({ at: this.s.now, text });
  }

  notify(
    personId: string,
    kind: NoticeKind,
    title: string,
    body: string,
    ref?: { entryId: string; holdId: string },
  ): void {
    this.s.notices.push({
      id: this.nextId('N'),
      personId,
      at: this.s.now,
      kind,
      title,
      body,
      ref,
      read: false,
      answered: false,
    });
    this.effect(`${who(this.s, personId)} へ通知「${title}」`);
  }

  newEntry(personId: string, slot: SlotKey, status: EntryStatus): Entry {
    const prefix = slot === 'X' || slot === 'Y' ? `H${slot}-` : 'R-';
    const entry: Entry = { id: this.nextId(prefix), personId, slot, status, createdAt: this.s.now };
    this.s.entries.push(entry);
    return entry;
  }
}

/**
 * Runs a command against a deep copy. On DomainError nothing is kept, so a rejected operation can
 * never leave half-applied cascades behind.
 */
export function execute<T>(
  state: EventState,
  actor: string,
  action: string,
  code: string,
  fn: (tx: Tx) => T,
): { state: EventState; result: CommandResult<T> } {
  const draft = structuredClone(state);
  const tx = new Tx(draft, actor);
  try {
    const value = fn(tx);
    draft.version += 1;
    draft.log.push({
      id: tx.nextId('L'),
      at: draft.now,
      actor,
      action,
      reason: tx.reason,
      effects: tx.effects,
    });
    const message = typeof value === 'string' ? value : action;
    return {
      state: draft,
      result: { ok: true, message, details: tx.effects.map((e) => e.text), code, value },
    };
  } catch (err) {
    if (err instanceof DomainError) {
      return { state, result: { ok: false, message: err.message, details: err.details, code } };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// Seat cascade helpers shared by every command.
// ---------------------------------------------------------------------------------------------

export function holdExpiry(s: EventState): Minute {
  return Math.min(s.now + HOLD_MINUTES, s.schedule.recruitEnd);
}

export function offerSeat(tx: Tx, entry: Entry): void {
  const s = tx.s;
  entry.status = 'offered';
  entry.hold = { id: tx.nextId('O'), issuedAt: s.now, expiresAt: holdExpiry(s) };
  tx.effect(`${slotLabel(s, entry.slot)}: ${who(s, entry.personId)} に繰り上げ案内（${hhmm(entry.hold.expiresAt)}まで1席取り置き）`);
  tx.notify(
    entry.personId,
    'offer',
    `${slotLabel(s, entry.slot)}に空きが出ました`,
    `${hhmm(entry.hold.expiresAt)}より前に承諾すると確定します（申込番号 ${entry.id}）。`,
    { entryId: entry.id, holdId: entry.hold.id },
  );
}

/**
 * Hands free seats to the head of the waitlist, one hold per seat. Stops when recruiting is over,
 * when the slot is closed, or while the slot is over capacity after a reduction (free = 0).
 */
export function fillSlot(tx: Tx, slot: SlotKey): void {
  const s = tx.s;
  if (slot === 'reserved' || s.slots[slot].closed || !isRecruiting(s)) return;
  if (slot === 'general' && lotteryPending(s)) return;
  while (freeSeats(s, slot) > 0) {
    const head = waitlist(s, slot)[0];
    if (!head) break;
    offerSeat(tx, head);
  }
}

export function endEntry(tx: Tx, entry: Entry, status: EntryStatus, note?: string): void {
  const s = tx.s;
  const before = STATUS_LABEL[entry.status];
  const wasSeated = SEATED.includes(entry.status);
  entry.status = status;
  delete entry.hold;
  if (note) entry.note = note;
  tx.effect(
    `${slotLabel(s, entry.slot)}: ${who(s, entry.personId)}（${entry.id}）${before} → ${STATUS_LABEL[status]}${wasSeated ? '・1席解放' : ''}`,
  );
}

export function confirm(tx: Tx, entry: Entry): void {
  const s = tx.s;
  entry.status = 'confirmed';
  delete entry.hold;
  tx.effect(`${slotLabel(s, entry.slot)}: ${who(s, entry.personId)}（${entry.id}）確定`);
  if (HANDSON_SLOTS.includes(entry.slot)) releaseOtherHandson(tx, entry);
}

/** Only one hands-on can be confirmed: the other session's wait/hold is released and refilled. */
function releaseOtherHandson(tx: Tx, confirmed: Entry): void {
  const other: SlotKey = confirmed.slot === 'X' ? 'Y' : 'X';
  const s = tx.s;
  const stale = s.entries.filter(
    (e) => e.personId === confirmed.personId && e.slot === other && ACTIVE.includes(e.status),
  );
  for (const e of stale) endEntry(tx, e, 'cancelled', `${slotLabel(s, confirmed.slot)}確定のため解放`);
  if (stale.length) fillSlot(tx, other);
}

/** Leaving the venue drops every hands-on wait/hold/seat of that person and refills them. */
export function leaveOnsite(tx: Tx, personId: string, note: string): void {
  const s = tx.s;
  for (const slot of HANDSON_SLOTS) {
    const mine = s.entries.filter(
      (e) => e.personId === personId && e.slot === slot && ACTIVE.includes(e.status),
    );
    for (const e of mine) endEntry(tx, e, 'cancelled', note);
    if (mine.length) fillSlot(tx, slot);
  }
}

export function markAnswered(s: EventState, holdId: string): void {
  for (const n of s.notices) if (n.ref?.holdId === holdId) n.answered = true;
}
