import { AppState, SlotId } from './model';

export interface SeatUsage {
  slot: SlotId;
  capacity: number;
  confirmed: number;
  /** Seats held for unanswered offers / invites. */
  held: number;
  /** General seats handed to the walk-in pool by no-shows (general only). */
  toWalkin: number;
  free: number;
  /** How many seats the slot is over capacity after a reduction. */
  overflow: number;
  waiting: number;
  applied: number;
}

/**
 * The single place that answers "how many seats are left".
 *
 * A seat is used by a confirmed entry *and* by an unanswered offer, so a held seat
 * can never be handed out twice. `free` is clamped at 0 and the excess is reported
 * as `overflow`; every "may I confirm / promote someone new" check reads `free`,
 * which is what keeps new confirmations stopped while a slot is over capacity.
 */
export function seatUsage(s: AppState, slot: SlotId): SeatUsage {
  const count = (sl: SlotId, status: string) =>
    s.entries.filter((e) => e.slot === sl && e.status === status).length;

  const base = {
    slot,
    confirmed: count(slot, 'confirmed'),
    held: count(slot, 'offered'),
    waiting: count(slot, 'waiting'),
    applied: count(slot, 'applied'),
    toWalkin: 0,
  };

  if (slot === 'general' || slot === 'walkin') {
    const cap = s.slots.general.capacity;
    const generalRaw = cap - count('general', 'confirmed') - count('general', 'offered');
    // A no-show first absorbs any overflow; only real empty seats reach the walk-in
    // pool. Not `noShows` alone: after a capacity cut that would re-open seats the
    // venue no longer has.
    const pool = Math.max(0, Math.min(count('general', 'noShow'), generalRaw));
    if (slot === 'walkin') {
      const raw = pool - base.confirmed;
      return { ...base, capacity: pool, free: Math.max(0, raw), overflow: Math.max(0, -raw) };
    }
    return {
      ...base,
      capacity: cap,
      toWalkin: pool,
      // Seats freed by no-shows belong to the walk-in pool, never to the old waitlist.
      free: Math.max(0, generalRaw - pool),
      overflow: Math.max(0, -generalRaw),
    };
  }

  const capacity = s.slots[slot].capacity;
  const raw = capacity - base.confirmed - base.held;
  return { ...base, capacity, free: Math.max(0, raw), overflow: Math.max(0, -raw) };
}
