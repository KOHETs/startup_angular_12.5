/** Demo time is minutes since 00:00 of the event day (18:00 = 1080). */
export type Minute = number;

export type SlotKey = 'general' | 'reserved' | 'online' | 'X' | 'Y';
export const MAIN_SLOTS: readonly SlotKey[] = ['general', 'reserved', 'online'];
export const ONSITE_SLOTS: readonly SlotKey[] = ['general', 'reserved'];
export const HANDSON_SLOTS: readonly SlotKey[] = ['X', 'Y'];

export type Role = 'participant' | 'staff';

export interface Person {
  id: string;
  name: string;
  role: Role;
  /** Created at the door from the walk-in seat pool. */
  walkin?: boolean;
}

export interface Slot {
  key: SlotKey;
  label: string;
  capacity: number;
  closed: boolean;
  closedReason?: string;
}

/**
 * applied  : lottery applicant before results are published
 * waiting  : in the waitlist (ordered by queueKey)
 * offered  : waitlist promotion holding one seat until hold.expiresAt
 * invited  : speaker/staff invitation holding one reserved seat until hold.expiresAt
 * confirmed: has a seat
 * absent   : was confirmed, marked absent on the day (seat moved to the walk-in pool)
 * cancelled/declined/expired/ended: no longer active
 */
export type EntryStatus =
  | 'applied'
  | 'waiting'
  | 'offered'
  | 'invited'
  | 'confirmed'
  | 'absent'
  | 'cancelled'
  | 'declined'
  | 'expired'
  | 'ended';

export interface Hold {
  id: string;
  issuedAt: Minute;
  expiresAt: Minute;
}

export interface Entry {
  /** 申込番号 */
  id: string;
  personId: string;
  slot: SlotKey;
  status: EntryStatus;
  createdAt: Minute;
  /** Waitlist order. Lottery losers use their rank; later joiners use 1_000_000 + sequence. */
  queueKey?: number;
  lotteryRank?: number;
  hold?: Hold;
  checkedInAt?: Minute;
  walkin?: boolean;
  /** Why the entry ended (cancel reason, absence reason, onsite cancellation…). */
  note?: string;
}

export interface Schedule {
  recruitStart: Minute;
  recruitEnd: Minute;
  checkinStart: Minute;
  releaseAt: Minute;
}

export interface LotteryRankItem {
  entryId: string;
  personId: string;
  rank: number;
  won: boolean;
}

export interface LotteryResult {
  seed: string;
  fingerprint: string;
  at: Minute;
  ranking: LotteryRankItem[];
}

export interface Announcement {
  draft: string;
  published?: { text: string; at: Minute; revision: number };
}

export type NoticeKind =
  | 'confirmed'
  | 'lottery'
  | 'invite'
  | 'offer'
  | 'expired'
  | 'venue'
  | 'cancelled'
  | 'waiting'
  | 'info';

export interface Notice {
  id: string;
  personId: string;
  at: Minute;
  kind: NoticeKind;
  title: string;
  body: string;
  /** For offers/invitations: the exact hold the notice was issued for. */
  ref?: { entryId: string; holdId: string };
  read: boolean;
  answered: boolean;
}

export interface LogEffect {
  at: Minute;
  text: string;
}

export interface LogEntry {
  id: string;
  at: Minute;
  actor: string;
  action: string;
  reason?: string;
  effects: LogEffect[];
}

export interface EventState {
  /** Bumped on every successful command; used for cross-tab sync. */
  version: number;
  scenario: string;
  eventTitle: string;
  venue: string;
  now: Minute;
  schedule: Schedule;
  recruitClosed: boolean;
  people: Person[];
  slots: Record<SlotKey, Slot>;
  generalMode: 'fcfs' | 'lottery';
  lottery?: LotteryResult;
  entries: Entry[];
  notices: Notice[];
  log: LogEntry[];
  announcement: Announcement;
  onsiteCancelled?: { at: Minute; reason: string };
  seq: number;
}

export interface CommandResult<T = unknown> {
  ok: boolean;
  message: string;
  details: string[];
  /** Source location that decided the outcome, shown in the UI. */
  code: string;
  value?: T;
}
