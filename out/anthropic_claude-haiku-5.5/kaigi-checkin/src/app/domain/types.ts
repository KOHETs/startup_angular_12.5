// 状態モデル。すべての操作は State -> Outcome の純粋関数として engine.ts に実装する。

export type SlotId = 'onsite' | 'staff' | 'online' | 'hx' | 'hy';

export const SLOT_LABEL: Record<SlotId, string> = {
  onsite: '現地一般枠',
  staff: '現地 登壇者・スタッフ枠',
  online: 'オンライン枠',
  hx: 'ハンズオンX',
  hy: 'ハンズオンY',
};

export type EntryStatus =
  | 'confirmed' // 確定（席を持つ）
  | 'offered' // 取り置き・案内中（席を持つ、期限あり）
  | 'waiting' // 待ち列
  | 'lottery' // 抽選応募中
  | 'cancelled' // 本人または運営によるキャンセル
  | 'expired' // 案内の辞退・期限切れ（待ちには自動で戻らない）
  | 'ended' // 募集締切で終了した待ち・応募
  | 'absent'; // 当日の欠席扱い

export const ACTIVE_STATUSES: readonly EntryStatus[] = ['confirmed', 'offered', 'waiting', 'lottery'];
export const SEAT_STATUSES: readonly EntryStatus[] = ['confirmed', 'offered'];

export interface Person {
  id: string;
  name: string;
  role: 'participant' | 'staff' | 'walk-in';
}

export interface Entry {
  id: string; // 申込番号
  personId: string;
  slot: SlotId;
  status: EntryStatus;
  seq: number;
  queueKey?: number; // 待ち順（小さいほど先頭）
  offerId?: string; // 案内ID。古い案内を識別する
  offerDeadline?: number;
  checkedInAt?: number;
  walkIn?: boolean;
  absentReason?: string;
  version: number; // 1件ごとの更新番号（欠席扱いの確認に使う）
}

export interface SlotState {
  capacity: number;
  suspended: boolean; // ハンズオン中止
}

export interface Settings {
  openAt: number;
  closeAt: number;
  checkinOpenAt: number;
  sameDayAt: number; // 当日枠の開放可能時刻
  onsiteMode: 'first-come' | 'lottery';
  lotterySeed: string;
  lotteryPublished: boolean;
}

export type NoticeKind = 'confirmed' | 'offer' | 'expired' | 'lottery' | 'closed' | 'handson' | 'absent' | 'info';

export interface Notification {
  id: string;
  personId: string;
  kind: NoticeKind;
  text: string;
  at: number;
  read: boolean;
  answered: boolean; // 回答済み（承諾・辞退）
  closed: boolean; // 案内自体が終了した
  offerId?: string;
  entryId?: string;
}

export interface HistoryItem {
  no: number;
  at: number;
  actor: string;
  action: string;
  outcome: 'ok' | 'rejected';
  effects: string[];
  version: number;
}

export interface State {
  version: number;
  clock: number;
  seq: number;
  settings: Settings;
  slots: Record<SlotId, SlotState>;
  persons: Person[];
  entries: Entry[];
  notifications: Notification[];
  history: HistoryItem[];
}

export interface Outcome {
  ok: boolean;
  message: string;
  state: State;
  details?: string[];
}

export interface LotteryRank {
  rank: number;
  entryId: string;
  personId: string;
  name: string;
  winner: boolean;
}

export interface LotteryPreview {
  fingerprint: string;
  seed: string;
  capacity: number;
  applicants: number;
  ranking: LotteryRank[];
}

export type BulkVerdict = 'ok' | 'already' | 'excluded' | 'unknown' | 'duplicate';

export interface BulkLine {
  line: number;
  input: string;
  id: string;
  verdict: BulkVerdict;
  reason: string;
}
