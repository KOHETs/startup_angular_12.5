/**
 * ドメインモデル。UI から独立した純粋な TypeScript で、時刻は「その日の 0:00 からの分」で持つ。
 * すべての状態は JSON 化できる（localStorage にそのまま保存する）。
 */
export type PersonId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
export type StaffId = 'S1' | 'S2';
export type ActorId = PersonId | StaffId | 'SYS';

/** onsite=現地一般 / staff=現地の登壇者・スタッフ確保枠 / online / hx,hy=同時刻の現地ハンズオン */
export type SlotId = 'onsite' | 'staff' | 'online' | 'hx' | 'hy';
export type HandsOnSlot = 'hx' | 'hy';

export type EntryStatus =
  | 'confirmed' // 確定
  | 'waiting' // 待ち
  | 'offered' // 取り置き（案内への回答待ち）
  | 'lottery' // 抽選応募（結果公開前）
  | 'absent' // 欠席扱い（当日）
  | 'cancelled' // 本人キャンセル
  | 'declined' // 案内を辞退
  | 'expired' // 案内の期限切れ
  | 'closed' // 募集締切で終了
  | 'released'; // システム/運営操作で解放

export interface Entry {
  id: string;
  personId: PersonId;
  slot: SlotId;
  status: EntryStatus;
  /** イベント本体の申込番号。ハンズオン枠の Entry には付かない。 */
  appNo?: string;
  /** 待ち順。小さいほど先。先着は申込順、抽選公開後は抽選順位。 */
  rank: number;
  offerId?: string;
  createdAt: number;
  endedAt?: number;
  endReason?: string;
  checkedInAt?: number;
  checkedInBy?: ActorId;
  absent?: { at: number; by: ActorId; reason: string };
  walkin?: boolean;
}

export type OfferStatus = 'open' | 'accepted' | 'declined' | 'expired' | 'voided' | 'closed';

/** 案内（取り置き）。通知は offerId で指すので、新しい案内を古い通知で承諾できない。 */
export interface OfferRecord {
  id: string;
  entryId: string;
  personId: PersonId;
  slot: SlotId;
  kind: 'promotion' | 'invite';
  offeredAt: number;
  expiresAt: number;
  status: OfferStatus;
  endedAt?: number;
  note?: string;
}

export type NotificationKind =
  | 'confirmed'
  | 'waiting'
  | 'lottery-applied'
  | 'lottery-won'
  | 'lottery-waiting'
  | 'offer'
  | 'invite'
  | 'expired'
  | 'venue-change'
  | 'handson-cancelled'
  | 'onsite-cancelled'
  | 'released'
  | 'closed';

export interface Notification {
  id: string;
  /** 同じ key の通知は二重に作らない */
  key: string;
  personId: PersonId;
  at: number;
  kind: NotificationKind;
  title: string;
  body: string;
  /** 既読（見たかどうか）。回答状況とは別。 */
  read: boolean;
  offerId?: string;
  /** 回答状況（承諾/辞退/期限切れ…）。既読とは別。 */
  answer: Exclude<OfferStatus, 'open'> | null;
}

export interface HistoryRecord {
  id: number;
  at: number;
  rev: number;
  actor: ActorId;
  action: string;
  /** この操作で変わった枠・案内を因果順に並べたもの */
  steps: string[];
  /** 人・申込番号・案内ID。古い画面が拒否された理由の説明に使う */
  subjects: string[];
  /** 実装箇所（ファイル › 関数） */
  code: string;
}

export interface Config {
  openAt: number;
  closeAt: number;
  checkinAt: number;
  walkinAt: number;
  onsiteMode: 'fcfs' | 'lottery';
  seed: string;
  offerMinutes: number;
  inviteMinutes: number;
}

export interface LotteryPreview {
  fingerprint: string;
  generatedAt: number;
  order: PersonId[];
}

export interface Announcement {
  id: string;
  venue: string;
  message: string;
  publishedAt: number;
  publishedBy: ActorId;
  audience: PersonId[];
}

export interface AnnouncementDraft {
  id: string;
  venue: string;
  message: string;
}

export interface EventState {
  version: 1;
  rev: number;
  now: number;
  config: Config;
  venue: string;
  onlineOnly: { at: number; by: ActorId; reason: string } | null;
  caps: Record<SlotId, number>;
  handsOnCancelled: Record<HandsOnSlot, { at: number; by: ActorId; reason: string } | null>;
  entries: Entry[];
  offers: Record<string, OfferRecord>;
  notifications: Notification[];
  history: HistoryRecord[];
  lottery: { published: boolean; publishedAt?: number; preview: LotteryPreview | null };
  /** 欠席扱いで「当日受付枠」に回った未使用の席数 */
  walkinSeats: number;
  announcements: Announcement[];
  announcementDraft: AnnouncementDraft | null;
  counters: { entry: number; app: number; offer: number; notif: number; rank: number; hist: number; ann: number };
}

export type Result<T = void> =
  | { ok: true; data: T; rev: number }
  | { ok: false; code: string; message: string; changes: string[]; data?: unknown };

export type Phase = 'before-open' | 'open' | 'closed';
