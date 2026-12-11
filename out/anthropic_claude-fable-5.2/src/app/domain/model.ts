/** Serializable domain state. Everything here must survive JSON round-trips (localStorage). */

export const MIN = 60_000;
/** Minutes a promotion offer stays answerable (capped by the registration deadline). */
export const OFFER_MINUTES = 10;

export type HandsonSlotId = 'hx' | 'hy';
/** `walkin` has no stored capacity: its size is derived from no-shows (see seats.ts). */
export type MainSlotId = 'general' | 'reserved' | 'online' | 'walkin';
export type SlotId = MainSlotId | HandsonSlotId;
export type CapacitySlotId = Exclude<SlotId, 'walkin'>;

export const HANDSON_SLOTS: readonly HandsonSlotId[] = ['hx', 'hy'];
export const MAIN_SLOTS: readonly MainSlotId[] = ['general', 'reserved', 'online', 'walkin'];
export const ONSITE_SLOTS: readonly SlotId[] = ['general', 'reserved', 'walkin'];
export const CAPACITY_SLOTS: readonly CapacitySlotId[] = [
  'general',
  'reserved',
  'online',
  'hx',
  'hy',
];
/** Slots that keep a waiting queue and therefore get automatic promotions. */
export const QUEUE_SLOTS: readonly CapacitySlotId[] = ['general', 'online', 'hx', 'hy'];

export type EntryStatus =
  | 'applied' // lottery application, result not published yet
  | 'waiting'
  | 'offered' // a seat is held while the person answers an offer / invite
  | 'confirmed'
  | 'noShow' // seat moved to the walk-in pool; restorable while that seat is unused
  | 'ended';

export type EndReason =
  | 'cancelled'
  | 'declined'
  | 'expired'
  | 'closed'
  | 'switched'
  | 'leftOnsite'
  | 'otherHandsonConfirmed'
  | 'sessionCancelled'
  | 'onlineOnly';

export interface Entry {
  /** 申込番号. `R-` for the event itself, `H-` for hands-on sessions. */
  id: string;
  personId: string;
  slot: SlotId;
  status: EntryStatus;
  /** Queue order. Lottery losers get fresh, rank-ordered values at publication. */
  seq: number;
  createdAt: number;
  confirmedAt?: number;
  offerId?: string;
  lotteryRank?: number;
  endReason?: EndReason;
  endedAt?: number;
  checkedInAt?: number;
  checkedInBy?: string;
  noShowAt?: number;
  noShowReason?: string;
}

export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'expired' | 'closed';

export interface Offer {
  id: string;
  entryId: string;
  personId: string;
  slot: SlotId;
  kind: 'promotion' | 'invite';
  issuedAt: number;
  expiresAt: number;
  status: OfferStatus;
  resolvedAt?: number;
}

export type NotificationKind =
  | 'confirmed'
  | 'lotteryResult'
  | 'invite'
  | 'promotion'
  | 'expired'
  | 'closed'
  | 'venueChange'
  | 'cancelled';

export interface Notification {
  id: string;
  personId: string;
  at: number;
  kind: NotificationKind;
  title: string;
  body: string;
  /** Answering acts on this exact offer, never on "the person's current offer". */
  offerId?: string;
  /** Read state only. Whether an offer was answered lives on the Offer. */
  readAt?: number;
}

export type Actor =
  { kind: 'participant'; id: string } | { kind: 'staff'; id: string } | { kind: 'system' };

export interface Effect {
  text: string;
  slot?: SlotId;
  personId?: string;
}

export interface Operation {
  id: string;
  at: number;
  actor: Actor;
  /** Command type = handler name in the domain code. */
  command: string;
  title: string;
  outcome: 'ok' | 'rejected';
  message: string;
  effects: Effect[];
}

export interface Person {
  id: string;
  name: string;
}

export interface SlotConfig {
  capacity: number;
  cancelled?: { at: number; reason: string };
}

export interface Schedule {
  openAt: number;
  closeAt: number;
  checkinAt: number;
  walkinAt: number;
}

export interface PublishedNotice {
  rev: number;
  at: number;
  by: string;
  venue: string;
  message: string;
}

export interface AppState {
  version: 1;
  /** Bumped on every accepted command; lets tabs/panels tell "newer" from "older". */
  rev: number;
  scenario: ScenarioId;
  now: number;
  schedule: Schedule;
  closeProcessed: boolean;
  title: string;
  venue: string;
  generalMode: 'fcfs' | 'lottery';
  lottery: {
    seed: string;
    published?: { at: number; seed: string; order: string[]; winnerCount: number };
  };
  onlineOnly?: { at: number; reason: string; by: string };
  noticeDraft: { rev: number; venue: string; message: string };
  notices: PublishedNotice[];
  persons: Person[];
  staff: Person[];
  slots: Record<CapacitySlotId, SlotConfig>;
  entries: Entry[];
  offers: Offer[];
  notifications: Notification[];
  history: Operation[];
  counters: {
    main: number;
    handson: number;
    offer: number;
    notification: number;
    op: number;
    seq: number;
  };
}

export type ScenarioId = 'standard' | 'lottery' | 'checkin' | 'preopen';

export type Result =
  | { ok: true; message: string; noop?: boolean; data?: unknown }
  | {
      ok: false;
      code: string;
      message: string;
      /** What changed since the screen the user acted on was rendered. */
      changes?: string[];
      data?: unknown;
    };

// ---------------------------------------------------------------- commands

export type ParticipantCommand =
  | { type: 'applyMain'; slot: 'general' | 'online' }
  | { type: 'applyHandson'; slot: HandsonSlotId }
  | { type: 'cancelEntry'; entryId: string }
  | { type: 'respondOffer'; offerId: string; accept: boolean }
  | { type: 'switchParticipation'; to: 'general' | 'online' }
  | { type: 'markRead'; notificationId: string };

export interface LotteryToken {
  seed: string;
  winnerCount: number;
  applicantIds: string[];
}

export type StaffCommand =
  | { type: 'setSchedule'; schedule: Schedule }
  | { type: 'setGeneralMode'; mode: 'fcfs' | 'lottery' }
  | { type: 'setLotterySeed'; seed: string }
  | { type: 'publishLottery'; preview: LotteryToken }
  | { type: 'setCapacity'; slot: CapacitySlotId; capacity: number }
  | { type: 'invite'; personId: string; minutes: number }
  | { type: 'transferReserved'; count: number }
  | { type: 'cancelHandson'; slot: HandsonSlotId; reason: string }
  | { type: 'saveNoticeDraft'; venue: string; message: string }
  | { type: 'publishNotice'; draftRev: number }
  | { type: 'confirmOnlineOnly'; expectedKeys: string[]; reason: string }
  | { type: 'checkIn'; entryId: string }
  | { type: 'undoCheckIn'; entryId: string; reason: string }
  | { type: 'bulkCheckIn'; text: string }
  | { type: 'markNoShow'; entryIds: string[]; reason: string }
  | { type: 'restoreNoShow'; entryId: string; reason: string }
  | { type: 'walkIn'; personId: string };

export type SystemCommand = { type: 'advanceTime'; minutes: number };

export type CommandBody = ParticipantCommand | StaffCommand | SystemCommand;
export type Command = CommandBody & { actor: Actor };

export const PARTICIPANT_COMMANDS: readonly string[] = [
  'applyMain',
  'applyHandson',
  'cancelEntry',
  'respondOffer',
  'switchParticipation',
  'markRead',
];

// ---------------------------------------------------------------- lookups

export const isHandson = (slot: SlotId): slot is HandsonSlotId => slot === 'hx' || slot === 'hy';
export const isOnsiteMain = (slot: SlotId): boolean =>
  slot === 'general' || slot === 'reserved' || slot === 'walkin';
export const isMain = (slot: SlotId): slot is MainSlotId => !isHandson(slot);

/** Statuses that count as "a valid application" for the one-route-per-person rule. */
export const isActive = (e: Entry): boolean => e.status !== 'ended';
/** Statuses that occupy a seat of the slot's capacity. */
export const holdsSeat = (e: Entry): boolean => e.status === 'confirmed' || e.status === 'offered';

export function activeMainEntry(s: AppState, personId: string): Entry | undefined {
  return s.entries.find((e) => e.personId === personId && isMain(e.slot) && isActive(e));
}

export function activeHandsonEntries(s: AppState, personId: string): Entry[] {
  return s.entries.filter((e) => e.personId === personId && isHandson(e.slot) && isActive(e));
}

export function findEntry(s: AppState, id: string): Entry | undefined {
  return s.entries.find((e) => e.id === id);
}

export function findOffer(s: AppState, id: string): Offer | undefined {
  return s.offers.find((o) => o.id === id);
}

export function waitingQueue(s: AppState, slot: SlotId): Entry[] {
  return s.entries
    .filter((e) => e.slot === slot && e.status === 'waiting')
    .sort((a, b) => a.seq - b.seq);
}

export function personName(s: AppState, id: string): string {
  const p = s.persons.find((x) => x.id === id) ?? s.staff.find((x) => x.id === id);
  return p ? p.name : id;
}

/** "A 佐藤 健" – the letter disambiguates the two people who share a name. */
export function personTag(s: AppState, id: string): string {
  return `${id} ${personName(s, id)}`;
}

export function actorLabel(s: AppState, a: Actor): string {
  if (a.kind === 'system') return 'システム';
  return a.kind === 'staff' ? `運営 ${personName(s, a.id)}` : `参加者${personTag(s, a.id)}`;
}
