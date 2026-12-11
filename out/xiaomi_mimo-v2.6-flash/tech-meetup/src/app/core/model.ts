export type SlotId = 'onsite' | 'online' | 'speaker' | 'handson-x' | 'handson-y' | 'dayof';

export type SlotKind = 'event' | 'reserved' | 'handson' | 'dayof';

export type AdmissionState =
  | 'applied'
  | 'waiting'
  | 'offered'
  | 'invited'
  | 'confirmed'
  | 'checkedin'
  | 'cancelled'
  | 'declined'
  | 'expired'
  | 'closed'
  | 'absent'
  | 'released';

export type OfferKind = 'waitlist' | 'invite';

export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';

export type LotteryMode = 'first-come' | 'lottery';

export interface Person {
  id: string;
  code: string;
  name: string;
  role: 'participant' | 'staff';
}

export interface Slot {
  id: SlotId;
  label: string;
  kind: SlotKind;
  capacity: number;
  mode: LotteryMode;
  seed: string;
  lotteryPublished: boolean;
  publishedHash: string | null;
  closed: boolean;
  closedReason: string | null;
  cancelled: boolean;
}

export interface Admission {
  id: string;
  personId: string;
  slotId: SlotId;
  /** イベント本体の申込番号。ハンズオンは null。 */
  appNo: number | null;
  state: AdmissionState;
  seq: number;
  lotteryRank: number | null;
  offerId: string | null;
  createdAt: number;
  checkedInAt: number | null;
  reason: string | null;
}

export interface Offer {
  id: string;
  personId: string;
  slotId: SlotId;
  admissionId: string;
  kind: OfferKind;
  createdAt: number;
  deadline: number;
  status: OfferStatus;
}

export type NotificationType =
  | 'confirmed'
  | 'lottery'
  | 'invitation'
  | 'promoted'
  | 'expired'
  | 'venue'
  | 'cancelled'
  | 'handson'
  | 'system';

export interface AppNotification {
  id: string;
  personId: string;
  type: NotificationType;
  title: string;
  body: string;
  at: number;
  read: boolean;
  responded: boolean;
  dedupeKey: string | null;
}

export interface HistoryEntry {
  id: string;
  opId: string;
  ver: number;
  at: number;
  actorId: string;
  text: string;
  slotId: SlotId | null;
  personId: string | null;
}

export interface Announcement {
  id: string;
  content: string;
  createdAt: number;
  publishedAt: number | null;
}

export interface LotteryPreview {
  id: string;
  slotId: SlotId;
  seed: string;
  capacity: number;
  participants: string[];
  order: string[];
  winners: string[];
  inputHash: string;
  createdAt: number;
}

export interface VenuePreview {
  id: string;
  targets: string[];
  groups: {
    onsiteConfirmed: string[];
    onsiteWaiting: string[];
    invitations: string[];
    handson: string[];
  };
  hash: string;
  createdAt: number;
}

export interface Settings {
  recruitmentStart: number;
  recruitmentEnd: number;
  checkinStart: number;
  dayofOpen: number;
}

export interface Counters {
  appNo: number;
  admission: number;
  offer: number;
  notif: number;
  history: number;
  op: number;
  lotteryPreview: number;
  venuePreview: number;
  announcement: number;
}

export interface AppState {
  schema: number;
  version: number;
  now: number;
  activeRoleId: string;
  settings: Settings;
  persons: Person[];
  slots: Slot[];
  admissions: Admission[];
  offers: Offer[];
  notifications: AppNotification[];
  history: HistoryEntry[];
  announcements: Announcement[];
  lotteryPreviews: LotteryPreview[];
  venuePreviews: VenuePreview[];
  counters: Counters;
}

export const STATE_SCHEMA = 1;

export const ACTIVE_ADMISSION_STATES: readonly AdmissionState[] = [
  'applied',
  'waiting',
  'offered',
  'invited',
  'confirmed',
  'checkedin',
];

export const HOLD_STATES: readonly AdmissionState[] = ['offered', 'invited'];

export const CONFIRMED_STATES: readonly AdmissionState[] = ['confirmed', 'checkedin'];

export const EVENT_BODY_SLOT_IDS: readonly SlotId[] = ['onsite', 'online', 'speaker', 'dayof'];

export const HANDSON_SLOT_IDS: readonly SlotId[] = ['handson-x', 'handson-y'];

export const ALL_SLOT_IDS: readonly SlotId[] = [
  'onsite',
  'online',
  'speaker',
  'handson-x',
  'handson-y',
  'dayof',
];

export function isActiveState(state: AdmissionState): boolean {
  return ACTIVE_ADMISSION_STATES.includes(state);
}

export function fmtTime(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = Math.floor(minutes) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function fmtAppNo(appNo: number | null): string {
  return appNo === null ? '-' : `#${String(appNo).padStart(4, '0')}`;
}

export const STATE_LABELS: Record<AdmissionState, string> = {
  applied: '抽選応募中',
  waiting: '待ち',
  offered: '案内中（取り置き）',
  invited: '招待中（取り置き）',
  confirmed: '確定',
  checkedin: '受付済み',
  cancelled: 'キャンセル',
  declined: '辞退',
  expired: '期限切れ',
  closed: '締切で終了',
  absent: '欠席扱い',
  released: '終了（離脱・中止）',
};
