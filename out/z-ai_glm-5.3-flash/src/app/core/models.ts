/**
 * データモデルとデモデータ。
 * 画面・状態管理・テストすべてから参照される「唯一の真実」。
 */

export type SlotId = 'onsite-general' | 'onsite-speaker' | 'online' | 'handson-x' | 'handson-y';
export type BodySlotId = 'onsite-general' | 'onsite-speaker' | 'online';
export type HandsonSlotId = 'handson-x' | 'handson-y';
export type SlotKind = 'onsite' | 'online' | 'handson';

/** 枠の静的定義(定員だけ状態として可変) */
export interface SlotDef {
  id: SlotId;
  name: string;
  shortName: string;
  kind: SlotKind;
  /** first-come=先着 / lottery=抽選(運営が選択) / reservation=確保枠(招待制) */
  selection: 'first-come' | 'lottery-candidate' | 'reservation';
}

export const SLOT_DEFS: Record<SlotId, SlotDef> = {
  'onsite-general': { id: 'onsite-general', name: '現地一般枠', shortName: '現地一般', kind: 'onsite', selection: 'lottery-candidate' },
  'onsite-speaker': { id: 'onsite-speaker', name: '登壇者・スタッフ枠(確保枠)', shortName: '登壇者枠', kind: 'onsite', selection: 'reservation' },
  'online': { id: 'online', name: 'オンライン枠', shortName: 'オンライン', kind: 'online', selection: 'first-come' },
  'handson-x': { id: 'handson-x', name: 'ハンズオンX', shortName: 'ハンズオンX', kind: 'handson', selection: 'first-come' },
  'handson-y': { id: 'handson-y', name: 'ハンズオンY', shortName: 'ハンズオンY', kind: 'handson', selection: 'first-come' },
};

export const BODY_SLOT_IDS: BodySlotId[] = ['onsite-general', 'onsite-speaker', 'online'];
export const HANDSON_SLOT_IDS: HandsonSlotId[] = ['handson-x', 'handson-y'];

export type PersonKind = 'participant' | 'staff';

export interface Person {
  id: string;
  name: string;
  appNumber: string;
  kind: PersonKind;
}

/** 申込・待ち・取り置き・抽選応募を1つのレコードで表す */
export type AppStatus = 'confirmed' | 'waiting' | 'hold' | 'lottery-entry' | 'cancelled';

export type HoldKind = 'promotion' | 'invitation';

export interface Application {
  id: string;
  personId: string;
  slotId: BodySlotId;
  status: AppStatus;
  /** 待ち列での申込順(後から並んだほど大きい)。表示上の順位は別途計算 */
  waitOrder: number | null;
  appliedAt: number;
  confirmedAt: number | null;
  cancelledAt: number | null;
  cancelReason: string | null;
  /** 取り置き(案内/招待)が有効なときのみ非null。承諾はこのトークンに対してのみ有効 */
  holdToken: string | null;
  holdDeadline: number | null;
  holdKind: HoldKind | null;
  /** 申込の経路(履歴・CSV表示用) */
  source: 'application' | 'lottery' | 'invitation' | 'day-slot';
}

export interface HandsonApplication {
  id: string;
  personId: string;
  slotId: HandsonSlotId;
  status: AppStatus;
  waitOrder: number | null;
  appliedAt: number;
  confirmedAt: number | null;
  cancelledAt: number | null;
  cancelReason: string | null;
  holdToken: string | null;
  holdDeadline: number | null;
  holdKind: HoldKind | null;
}

export interface LotteryEntry {
  personId: string;
  at: number;
}

export interface LotteryRow {
  personId: string;
  status: 'winner' | 'loser';
  rank: number;
}

export interface LotteryPreview {
  createdAt: number;
  seed: string;
  capacity: number;
  applicantIds: string[];
  fingerprint: string;
  rows: LotteryRow[];
}

export interface LotteryPublication {
  publishedAt: number;
  seed: string;
  capacity: number;
  applicantIds: string[];
  order: string[];
}

export interface VenueNoticeDraft {
  title: string;
  body: string;
  revision: number;
}

export interface VenueNoticePublication {
  revision: number;
  publishedAt: number;
  title: string;
  body: string;
  targetIds: string[];
}

export interface VenueNoticePreview {
  createdAt: number;
  revision: number;
  fingerprint: string;
  targetIds: string[];
}

export interface AffectedSummary {
  confirmedIds: string[];
  waitingIds: string[];
  holdIds: string[];
  invitationIds: string[];
  handsonIds: string[];
  lotteryEntryIds: string[];
  targetIds: string[];
}

export interface OnlineOnlyPreview {
  createdAt: number;
  fingerprint: string;
  summary: AffectedSummary;
}

export interface OnlineOnlyCommit {
  at: number;
  reason: string;
  affectedIds: string[];
}

export type NotificationType =
  | 'confirmed'
  | 'lottery-result'
  | 'invitation'
  | 'promotion'
  | 'expired'
  | 'venue-change'
  | 'cancelled'
  | 'hands-on'
  | 'info';

export interface AppNotification {
  id: string;
  personId: string;
  type: NotificationType;
  message: string;
  at: number;
  /** 案内・招待の回答に使うトークン。古い通知では新しい案内を承諾できない */
  token: string | null;
  readAt: number | null;
  answeredAt: number | null;
}

export interface HistoryEntry {
  id: string;
  at: number;
  actorId: string;
  actorName: string;
  action: string;
  title: string;
  effects: string[];
  version: number;
}

export interface ReceptionRecord {
  checkedInAt: number | null;
  revokedAt: number | null;
  revokedReason: string | null;
  absentAt: number | null;
  absentReason: string | null;
}

export interface EventSettings {
  recruitmentStart: number;
  recruitmentDeadline: number;
  receptionStart: number;
  daySlotReleaseTime: number;
  /** 繰り上げ案内の回答猶予(分) */
  offerWindowMinutes: number;
}

export interface AppState {
  schemaVersion: number;
  /** 状態が変わるたびに増える。古い画面(パネル)の検出に使う */
  version: number;
  /** デモ時計(0:00からの分数) */
  clock: number;
  settings: EventSettings;
  generalMode: 'unset' | 'first-come' | 'lottery';
  slots: Record<SlotId, { capacity: number }>;
  people: Person[];
  applications: Application[];
  handson: HandsonApplication[];
  handsonCancelled: Record<HandsonSlotId, boolean>;
  lotteryEntries: LotteryEntry[];
  lotteryPreview: LotteryPreview | null;
  lotteryPublication: LotteryPublication | null;
  venueDraft: VenueNoticeDraft;
  venueNoticePreview: VenueNoticePreview | null;
  venuePublication: VenueNoticePublication | null;
  onlineOnlyPreview: OnlineOnlyPreview | null;
  onlineOnlyCommit: OnlineOnlyCommit | null;
  notifications: AppNotification[];
  history: HistoryEntry[];
  reception: Record<string, ReceptionRecord>;
  seq: number;
}

export type EngineErrorCode =
  | 'not-participant'
  | 'not-staff'
  | 'guard'
  | 'not-found'
  | 'duplicate'
  | 'stale';

export type EngineResult =
  | { ok: true; state: AppState; info?: string }
  | { ok: false; code: EngineErrorCode; message: string };

export const EVENT_TITLE = '技術勉強会 #34「Angular実践ハンズオン」';

export function makePeople(): Person[] {
  return [
    { id: 'A', name: '佐藤 花', appNumber: '1001', kind: 'participant' },
    { id: 'B', name: '鈴木 一郎', appNumber: '1002', kind: 'participant' },
    { id: 'C', name: '高橋 雄太', appNumber: '1003', kind: 'participant' },
    { id: 'D', name: '山田 太郎', appNumber: '1004', kind: 'participant' },
    { id: 'E', name: '田中 美咲', appNumber: '1005', kind: 'participant' },
    { id: 'F', name: '山田 太郎', appNumber: '1006', kind: 'participant' },
    { id: 'G', name: '伊藤 健', appNumber: '1007', kind: 'participant' },
    { id: 'H', name: '小林 春香', appNumber: '1008', kind: 'participant' },
    { id: 'staff-1', name: '堀口 未来(運営1)', appNumber: '9001', kind: 'staff' },
    { id: 'staff-2', name: '水野 亘(運営2)', appNumber: '9002', kind: 'staff' },
  ];
}

export const PERSON_IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'staff-1', 'staff-2'];

/** 分(0:00からの経過) → "HH:MM" */
export function fmtTime(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function personById(s: AppState, id: string): Person | undefined {
  return s.people.find((p) => p.id === id);
}

export function personName(s: AppState, id: string): string {
  const p = personById(s, id);
  if (!p) return id;
  return p.kind === 'staff' ? p.name : `${p.name}(${p.id})`;
}
